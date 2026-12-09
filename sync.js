// Optimistic revision synchronization. Never silently overwrite concurrent edits.
const el = (id) => document.getElementById(id),
  status = (s) => (el("cloudStatus").textContent = s);
const config = window.HAN_FIREBASE,
  owner = window.HAN_OWNER_UID;
let adminUnsub,
  unsubscribe,
  auth,
  db,
  api,
  ref,
  uid,
  working = false,
  conflict = false,
  timer,
  meta;
const metaKey = () => `hanwords-v3-meta:${uid}`;
const legacyBackupKey = () =>
  `hanwords-v3-legacy-backup:${config.projectId}:${uid}`;
function backupLegacy(raw) {
  const key = legacyBackupKey();
  const previous = localStorage.getItem(key);
  if (previous !== null && previous !== raw)
    throw Error("既存の旧端末バックアップを保護しています");
  localStorage.setItem(key, raw);
  if (localStorage.getItem(key) !== raw)
    throw Error("旧端末データのバックアップに失敗しました");
}
function downloadLegacy() {
  const raw = localStorage.getItem(legacyBackupKey());
  if (raw === null) return;
  const url = URL.createObjectURL(
    new Blob([raw], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "hanwords-v2-backup.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const snapshot = () => JSON.stringify(window.hanBridge.get());
const persist = () => localStorage.setItem(metaKey(), JSON.stringify(meta));
function schedule() {
  clearTimeout(timer);
  timer = setTimeout(sync, 1200);
}
window.hanSync = {
  changed() {
    if (uid) schedule();
  },
};
function displayTime() {
  el("cloudTime").textContent = meta?.time
    ? "最終同期：" + new Date(meta.time).toLocaleString("ja-JP")
    : "";
}
function accept(remote) {
  window.hanBridge.apply(JSON.parse(remote.payload));
  meta = { rev: remote.rev, base: snapshot(), time: Date.now() };
  persist();
  displayTime();
}
async function sync(manual = false) {
  if (!uid) {
    if (manual === true) status("ログインが必要です");
    return;
  }
  if (working) {
    if (manual === true) status("同期処理中です。完了までお待ちください");
    return;
  }
  if (conflict) {
    status(
      "競合：端末データを保護しています。競合解決ボタンを確認してください",
    );
    return;
  }
  if (!navigator.onLine) {
    status("オフライン：端末に保存済み");
    return;
  }
  working = true;
  status("クラウドに接続中…");
  const active = uid;
  try {
    const local = snapshot();
    const remote = await api.getDocFromServer(ref);
    if (uid !== active) return;
    const r = remote.exists() ? remote.data() : null;
    if (!meta) {
      if (r) {
        if (window.hanBridge.busy()) {
          status("学習終了後に初回同期します");
          return;
        }
        if (
          !confirm(
            "クラウドに既存データがあります。端末のJSONバックアップを保存してからクラウドの内容を読み込みますか？ キャンセルすると同期を停止します。",
          )
        ) {
          conflict = true;
          el("cloudResolve").hidden = false;
          status("初回同期の確認待ち");
          return;
        }
        window.hanBridge.backup();
        accept(r);
        status("クラウド同期済み");
        return;
      }
      if (manual !== true) {
        status("初回登録待ち：「今すぐ同期」を押してください");
        return;
      }
      if (!confirm("現在の端末データをクラウドに初回登録しますか？")) {
        status("初回登録を保留");
        return;
      }
      meta = { rev: 0, base: null };
    }
    const dirty = local !== meta.base;
    if ((r?.rev || 0) !== meta.rev) {
      if (dirty || !r) {
        conflict = true;
        el("cloudResolve").hidden = false;
        status("競合：両端末の変更を保護しています");
        return;
      }
      if (window.hanBridge.busy()) {
        status("学習終了後に同期します");
        return;
      }
      accept(r);
      status("クラウド同期済み");
      return;
    }
    if (dirty) {
      if (new TextEncoder().encode(local).length > 850000)
        throw Error(
          "保存容量上限に近づいています。JSONをバックアップしてください",
        );
      const rev = meta.rev;
      await api.runTransaction(db, async (tx) => {
        const doc = await tx.get(ref);
        if ((doc.exists() ? doc.data().rev : 0) !== rev)
          throw Error("REV_CONFLICT");
        tx.set(ref, {
          rev: rev + 1,
          payload: local,
          updatedAt: api.serverTimestamp(),
        });
      });
      if (uid !== active) return;
      meta = { rev: rev + 1, base: local, time: Date.now() };
      persist();
    }
    displayTime();
    status("クラウド同期済み");
    if (snapshot() !== meta.base) schedule();
  } catch (e) {
    if (e.message === "REV_CONFLICT") {
      conflict = true;
      el("cloudResolve").hidden = false;
      status("競合：変更を保護しています");
    } else
      status(
        "同期未完了：" +
          (e.code || "") +
          " " +
          e.message +
          "（端末保存は維持）",
      );
  } finally {
    working = false;
  }
}
async function resolve() {
  if (!uid || working || window.hanBridge.busy()) {
    status("学習終了後に操作してください");
    return;
  }
  try {
    const r = await api.getDocFromServer(ref);
    if (!r.exists()) {
      status("クラウドデータなし。管理者に確認してください");
      return;
    }
    window.hanBridge.backup();
    if (
      !confirm(
        "端末のバックアップを保存しましたか？ OKでクラウド版を読み込みます。端末版の変更はJSONにのみ残ります。キャンセルで保留します。",
      )
    )
      return;
    accept(r.data());
    conflict = false;
    el("cloudResolve").hidden = true;
    status("クラウド同期済み");
  } catch (e) {
    status(e.message);
  }
}
async function boot() {
  await window.hanReady;
  if (!config?.apiKey) {
    status("Firebase未設定：端末保存で利用できます");
    el("cloudLogin").disabled = true;
    return;
  }
  try {
    const [app, a, f] = await Promise.all(
      ["app", "auth", "firestore"].map(
        (n) =>
          import(`https://www.gstatic.com/firebasejs/11.10.0/firebase-${n}.js`),
      ),
    );
    api = f;
    const instance = app.initializeApp(config);
    auth = a.getAuth(instance);
    db = f.getFirestore(instance);
    el("cloudLogin").onclick = async () => {
      try {
        await a.signInWithPopup(auth, new a.GoogleAuthProvider());
      } catch (e) {
        status("ログイン失敗：" + e.message);
      }
    };
    const gate = (message, open = false) => {
      el("gateStatus").textContent = message;
      el("gate").hidden = open;
      el("privateApp").hidden = !open;
      el("privateApp").inert = !open;
    };
    el("gateLogin").onclick = el("cloudLogin").onclick;
    const adminPanel = el("adminPanel");
    const adminHome = adminPanel.parentNode;
    const adminNext = adminPanel.nextSibling;
    el("legacyBackup").onclick = downloadLegacy;
    async function logout() {
      if (working || window.hanBridge.busy()) {
        status("学習・同期終了後に操作してください");
        return;
      }
      if (uid) {
        await sync(true);
        if (!meta || snapshot() !== meta.base || conflict) {
          status("未同期データがあるためログアウトできません");
          return;
        }
        if (localStorage.getItem(legacyBackupKey()) !== null) {
          downloadLegacy();
          if (
            !confirm(
              "旧端末バックアップを保存しましたか？ OKで端末から削除します。",
            )
          )
            return;
          localStorage.removeItem(legacyBackupKey());
        }
        localStorage.removeItem(metaKey());
      }
      window.hanBridge.close(true);
      await a.signOut(auth);
    }
    el("gateLogout").onclick = el("cloudLogout").onclick = logout;
    el("cloudNow").onclick = () => sync(true);
    el("cloudResolve").onclick = resolve;
    a.onAuthStateChanged(auth, async (user) => {
      clearTimeout(timer);
      unsubscribe?.();
      adminUnsub?.();
      adminPanel.hidden = true;
      adminHome.insertBefore(adminPanel, adminNext);
      el("pendingPanel").hidden = true;
      el("approvedPanel").hidden = true;
      el("members").replaceChildren();
      el("approvedMembers").replaceChildren();
      el("legacyBackup").hidden = true;
      uid = null;
      meta = null;
      conflict = false;
      window.hanBridge.close();
      gate("ログインしてください");
      el("gateLogin").hidden = !!user;
      el("gateLogout").hidden = !user;
      el("cloudLogin").hidden = true;
      el("cloudLogout").hidden = !user;
      el("cloudNow").hidden = !user;
      if (!user) return;
      try {
        const member = f.doc(db, "members", user.uid),
          adm = await f.getDocFromServer(f.doc(db, "admins", user.uid));
        let m = await f.getDocFromServer(member);
        if (!m.exists()) {
          await f.setDoc(member, {
            email: user.email,
            status: "pending",
            createdAt: f.serverTimestamp(),
          });
          m = await f.getDocFromServer(member);
        }
        if (!adm.exists() && m.data().status !== "approved") {
          gate("承認待ち・または利用停止中。承認後に再ログインしてください");
          return;
        }
        el("adminPanel").hidden = !adm.exists();
        if (adm.exists()) {
          adminUnsub = f.onSnapshot(
            f.collection(db, "members"),
            (list) => {
              const pending = list.docs.filter(
                  (d) => d.data().status === "pending",
                ),
                others = list.docs.filter(
                  (d) => d.data().status !== "pending" && d.id !== user.uid,
                );
              renderMembers(pending, "members", "pendingPanel", true);
              renderMembers(others, "approvedMembers", "approvedPanel", false);
            },
            (e) => status(e.message),
          );
        }
        uid = user.uid;
        window.hanBridge.open(uid);
        ref = f.doc(db, "users", uid, "sync", "snapshot");
        try {
          meta = JSON.parse(localStorage.getItem(metaKey()) || "null");
        } catch {}
        const remote = await f.getDocFromServer(ref);
        if (!meta && remote.exists()) {
          if (
            localStorage.getItem("hanwords-v3:" + uid) &&
            JSON.stringify(window.hanBridge.get().data) !==
              JSON.stringify(JSON.parse(remote.data().payload).data)
          ) {
            throw Error(
              "端末とクラウドのデータが異なります。管理者に連絡してください",
            );
          }
          const legacy =
            uid === owner ? localStorage.getItem("hanwords-v1") : null;
          if (legacy !== null) backupLegacy(legacy);
          accept(remote.data());
          if (legacy !== null) {
            localStorage.removeItem("hanwords-v1");
            localStorage.removeItem("hanwords-answer-mode");
          }
        } else if (!meta && !remote.exists()) {
          if (uid === owner && localStorage.getItem("hanwords-v1"))
            window.hanBridge.apply({
              data: JSON.parse(localStorage.getItem("hanwords-v1")),
              mode: localStorage.getItem("hanwords-answer-mode"),
            });
          meta = { rev: 0, base: null };
          persist();
        }
        el("legacyBackup").hidden =
          localStorage.getItem(legacyBackupKey()) === null;
        el("cloudAccount").textContent = user.email;
        gate("", true);
        function renderMembers(docs, target, panel, pending) {
          const host = el(target);
          host.replaceChildren();
          el(panel).hidden = !docs.length;
          if (!docs.length) return;
          const table = document.createElement("table");
          table.className = "member-table";
          const head = table.createTHead().insertRow();
          for (const label of ["メールアドレス", "状態", "操作"]) {
            const th = document.createElement("th");
            th.textContent = label;
            head.append(th);
          }
          const body = table.createTBody();
          for (const d of docs) {
            const row = body.insertRow();
            row.insertCell().textContent = d.data().email;
            row.insertCell().textContent = {
              pending: "承認待ち",
              approved: "承認済み",
              suspended: "利用停止",
            }[d.data().status];
            const cell = row.insertCell();
            for (const [st, label] of pending
              ? [
                  ["approved", "承認"],
                  ["suspended", "却下"],
                ]
              : d.data().status === "approved"
                ? [["suspended", "利用停止"]]
                : [["approved", "再承認"]]) {
              const b = document.createElement("button");
              b.textContent = label;
              b.className = st === "approved" ? "primary" : "";
              b.onclick = async () => {
                if (!confirm(window.hanT(label + "しますか？"))) return;
                b.disabled = true;
                try {
                  await f.updateDoc(d.ref, { status: st });
                } catch (e) {
                  status(e.message);
                  b.disabled = false;
                }
              };
              cell.append(b);
            }
          }
          host.append(table);
        }

        unsubscribe = f.onSnapshot(
          ref,
          (d) => {
            if (
              !d.metadata.hasPendingWrites &&
              d.exists() &&
              d.data().rev !== meta?.rev
            )
              schedule();
          },
          (e) => status(e.code),
        );
        await sync();
      } catch (e) {
        gate("接続失敗：" + e.message);
        if (!adminPanel.hidden) el("gate").append(adminPanel);
        uid = null;
        window.hanBridge.close();
      }
    });
    el("deleteAccount").hidden = true;
    window.addEventListener("online", sync);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) sync();
    });
    setInterval(() => {
      if (uid && !window.hanBridge.busy()) sync();
    }, 30000);
  } catch (e) {
    status(
      "クラウド接続不可：" +
        (e.code || "") +
        " " +
        e.message +
        "（端末保存は維持）",
    );
  }
}
boot();
