"use strict";
const $ = (id) => document.getElementById(id);
let KEY = null;
const key = (w) => JSON.stringify([w.category, w.id]);
let state = { words: [], stats: {}, days: {}, variants: [] },
  quiz = [],
  pos = 0,
  graded = false,
  correct = 0,
  wrong = 0,
  limit = 50,
  wordsExpanded = false,
  editing = null,
  mistakes = [];
function save(next = state) {
  if (!KEY) return false;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
    state = next;
    window.hanSync?.changed();
    return true;
  } catch (e) {
    alert(
      "保存できませんでした。端末の空き容量を確認し、バックアップしてください。",
    );
    return false;
  }
}
function parseCSV(text) {
  const rows = [];
  let row = [],
    cell = "",
    quoted = false;
  text = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    let c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\r" || c === "\n") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (quoted) throw Error("CSVの引用符が閉じていません");
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}
function legacyLabel(category) {
  return /^(初級|中級|上級)/.exec(category)?.[0] || "未分類";
}
function validate(w, legacy = false) {
  if (
    !w ||
    !Number.isSafeInteger(Number(w.id)) ||
    Number(w.id) < 1 ||
    ![w.korean, w.japanese, w.category].every(
      (v) => typeof v === "string" && v.trim(),
    )
  )
    throw Error("番号・韓国語・日本語・分類を確認してください");
  const label =
    legacy && w.label === undefined ? legacyLabel(w.category.trim()) : w.label;
  if (typeof label !== "string" || !label.trim())
    throw Error(window.hanT("ラベルを入力してください"));
  return {
    id: Number(w.id),
    korean: w.korean.trim(),
    japanese: w.japanese.trim(),
    category: w.category.trim(),
    label: label.trim(),
  };
}
function wordsFromCSV(text) {
  const rows = parseCSV(text),
    h = rows.shift()?.map((x) => x.trim().toLowerCase()) || [],
    cols = ["id", "korean", "japanese", "category", "label"];
  if (cols.some((c) => !h.includes(c)))
    throw Error(
      window.hanT(
        "CSVの見出しは id,korean,japanese,category,label にしてください",
      ),
    );
  return rows.map((r, i) => {
    try {
      return validate(
        Object.fromEntries(cols.map((c) => [c, r[h.indexOf(c)]])),
      );
    } catch (e) {
      throw Error(`${i + 2}行目: ${e.message}`);
    }
  });
}
function unique(ws) {
  return [...new Map(ws.map((w) => [key(w), w])).values()];
}
function setStudyScreen(active) {
  $("studySetup").hidden = active;
  document.querySelector("#privateApp nav").hidden = active;
  document.querySelector("#privateApp header").hidden = active;
  document.querySelector("#privateApp footer").hidden = active;
  document.querySelector(".language-picker").hidden = active;
}
function stopQuiz() {
  setStudyScreen(false);
  quiz = [];
  mistakes = [];
  $("resultPanel").hidden = true;
  $("quiz").hidden = true;
  $("result").textContent = "";
}
function fillSelect(id, values) {
  const sel = $(id),
    old = sel.value;
  sel.replaceChildren(new Option("すべて", ""));
  for (const value of [...new Set(values)].sort()) {
    const option = new Option(value, value);
    option.dataset.userText = "true";
    sel.add(option);
  }
  sel.value = [...sel.options].some((o) => o.value === old) ? old : "";
}
function refreshDeck() {
  fillSelect(
    "deck",
    state.words
      .filter(
        (w) => !$("studyLabel").value || w.label === $("studyLabel").value,
      )
      .map((w) => w.category),
  );
}
$("studyLabel").onchange = refreshDeck;
function refresh() {
  renderVariants();
  fillSelect(
    "studyLabel",
    state.words.map((w) => w.label),
  );
  refreshDeck();
  $("labelOptions").replaceChildren(
    ...[...new Set(state.words.map((w) => w.label))]
      .sort()
      .map((v) => new Option(v, v)),
  );
  renderList();
  renderHistory();
}
function setWordsExpanded(expanded) {
  wordsExpanded = expanded;
  limit = 50;
  $("search").value = "";
  $("wordListPanel").hidden = !expanded;
  $("toggleWords").setAttribute("aria-expanded", String(expanded));
  $("toggleWords").textContent = expanded ? "非表示" : "表示";
  renderList();
}
function renderList() {
  if (!wordsExpanded) {
    $("count").textContent = `${state.words.length}件`;
    $("wordList").replaceChildren();
    $("more").hidden = true;
    return;
  }
  const q = $("search").value.trim().toLowerCase(),
    list = state.words
      .filter((w) =>
        [w.id, w.korean, w.japanese, w.category, w.label].some((v) =>
          String(v).toLowerCase().includes(q),
        ),
      )
      .sort((a, b) => a.category.localeCompare(b.category) || a.id - b.id);
  $("count").textContent = `${list.length}件（全${state.words.length}件）`;
  $("wordList").replaceChildren();
  for (const w of list.slice(0, limit)) {
    const r = document.createElement("div");
    r.className = "entry";
    const d = document.createElement("div"),
      s = document.createElement("small");
    d.textContent = `${w.korean} — ${w.japanese}`;
    s.textContent = `${w.label} / ${w.category} / ${w.id} / 総合 ${mastery(w, "random")}%（韓日 ${mastery(w, "ko")}%・日韓 ${mastery(w, "ja")}%）`;
    d.append(document.createElement("br"), s);
    const edit = document.createElement("button"),
      del = document.createElement("button");
    edit.textContent = "編集";
    del.textContent = "削除";
    edit.onclick = () => {
      editing = key(w);
      $("eid").value = w.id;
      $("eko").value = w.korean;
      $("eja").value = w.japanese;
      $("ecat").value = w.category;
      $("elabel").value = w.label;
      $("editor").scrollIntoView({ block: "center" });
    };
    del.onclick = () => {
      if (!confirm(`${w.korean} を削除しますか？`)) return;
      const stats = { ...state.stats };
      delete stats[key(w)];
      if (
        save({
          ...state,
          words: state.words.filter((x) => key(x) !== key(w)),
          stats,
        })
      ) {
        stopQuiz();
        refresh();
      }
    };
    r.append(d, edit, del);
    $("wordList").append(r);
  }
  $("more").hidden = list.length <= limit;
}
function directional(w, dir) {
  return (
    state.stats[key(w)]?.directions?.[dir] || { right: 0, wrong: 0, streak: 0 }
  );
}
function mastery(w, dir) {
  if (dir === "random") return (mastery(w, "ko") + mastery(w, "ja")) / 2;
  return Math.min(4, directional(w, dir).streak) * 25;
}
function studied(w, dir) {
  if (dir === "random") return studied(w, "ko") || studied(w, "ja");
  const d = directional(w, dir);
  return d.right + d.wrong > 0;
}
function avg(ws, dir) {
  return ws.length
    ? Math.round(ws.reduce((a, w) => a + mastery(w, dir), 0) / ws.length)
    : 0;
}
function meter(parent, label, value, cls = "") {
  const row = document.createElement("div");
  row.className = "master-meter " + cls;
  const text = document.createElement("div");
  text.className = "meter-label";
  const a = document.createElement("span"),
    b = document.createElement("strong");
  a.textContent = label;
  b.textContent = value + "%";
  text.append(a, b);
  const bar = document.createElement("progress");
  bar.max = 100;
  bar.value = value;
  bar.setAttribute("aria-label", label);
  row.append(text, bar);
  parent.append(row);
}
function renderMastery() {
  const sel = $("masterDeck");
  fillSelect(
    "masterLabel",
    state.words.map((w) => w.label),
  );
  const selected = state.words.filter(
    (w) => !$("masterLabel").value || w.label === $("masterLabel").value,
  );
  fillSelect(
    "masterDeck",
    selected.map((w) => w.category),
  );
  const ws = selected.filter((w) => !sel.value || w.category === sel.value),
    box = $("masterSummary"),
    ranges = $("masterRanges");
  box.replaceChildren();
  ranges.replaceChildren();
  const hero = document.createElement("div");
  hero.className = "master-hero";
  const pct = avg(ws, "random");
  hero.textContent = pct + "%";
  box.append(hero);
  const info = document.createElement("p");
  const full = ws.filter((w) => mastery(w, "random") === 100).length,
    un = ws.filter((w) => !studied(w, "random")).length;
  info.textContent = `全${ws.length}語 / 習得済み ${full}語 / 学習中 ${ws.length - full - un}語 / 未学習 ${un}語`;
  box.append(info);
  meter(box, "韓国語 → 日本語", avg(ws, "ko"), "ko");
  meter(box, "日本語 → 韓国語", avg(ws, "ja"), "ja");
  meter(
    box,
    "学習済み単語の割合",
    ws.length ? Math.round(((ws.length - un) / ws.length) * 100) : 0,
  );
  const groups = new Map();
  for (const w of ws) {
    if (!groups.has(w.label)) groups.set(w.label, []);
    groups.get(w.label).push(w);
  }
  for (const [label, items] of [...groups].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const panel = document.createElement("details"),
      heading = document.createElement("summary");
    panel.className = "master-range";
    heading.textContent = `${label} / ${avg(items, "random")}% (${items.length})`;
    heading.dataset.userText = "true";
    panel.append(heading);
    meter(panel, "韓 → 日", avg(items, "ko"), "ko");
    meter(panel, "日 → 韓", avg(items, "ja"), "ja");
    for (const category of [...new Set(items.map((w) => w.category))].sort()) {
      const subset = items.filter((w) => w.category === category);
      const section = document.createElement("div");
      section.className = "master-range";
      meter(section, `${category} (${subset.length})`, avg(subset, "random"));
      meter(section, "韓 → 日", avg(subset, "ko"), "ko");
      meter(section, "日 → 韓", avg(subset, "ja"), "ja");
      panel.append(section);
    }
    ranges.append(panel);
  }
  if (!ws.length) ranges.textContent = "単語を登録してください。";
}
$("masterDeck").onchange = renderMastery;
$("masterLabel").onchange = () => {
  $("masterDeck").value = "";
  renderMastery();
};
let historyMonth = "",
  lastCurrentMonth = "";
$("historyMonth").onchange = () => {
  historyMonth = $("historyMonth").value;
  renderHistory();
};
function renderHistory() {
  const allEntries = Object.entries(state.days).sort(([a], [b]) =>
    b.localeCompare(a),
  );
  const currentMonth = dayKey().slice(0, 7);
  if (lastCurrentMonth !== currentMonth) historyMonth = currentMonth;
  lastCurrentMonth = currentMonth;
  const months = [
    ...new Set([currentMonth, ...allEntries.map(([day]) => day.slice(0, 7))]),
  ]
    .sort()
    .reverse();
  if (!months.includes(historyMonth)) historyMonth = currentMonth;
  $("historyMonth").replaceChildren(...months.map((m) => new Option(m, m)));
  $("historyMonth").value = historyMonth;
  const entries = allEntries.filter(([day]) =>
    day.startsWith(historyMonth + "-"),
  );
  const monthlyTotal = entries.reduce((a, [, d]) => a + d.right + d.wrong, 0);
  const sum = allEntries.reduce(
    (a, [, d]) => ({ right: a.right + d.right, wrong: a.wrong + d.wrong }),
    { right: 0, wrong: 0 },
  );
  const total = sum.right + sum.wrong,
    rate = total ? Math.round((sum.right / total) * 100) : 0;
  const summary = $("summary");
  summary.replaceChildren();
  for (const [label, value] of [
    ["累計問題数", `${total}問`],
    ["月間累計問題数", `${monthlyTotal}問`],
    ["累計正答率", total ? `${rate}%` : "—"],
  ]) {
    const box = document.createElement("span"),
      name = document.createElement("small"),
      val = document.createElement("strong");
    name.textContent = label;
    val.textContent = value;
    box.append(name, val);
    summary.append(box);
  }
  const days = $("days");
  days.firstElementChild?._historyObserver?.disconnect();
  days.replaceChildren();
  if (!entries.length) {
    const msg = document.createElement("p");
    msg.className = "daily-empty";
    msg.textContent = "まだ学習記録がありません。";
    days.append(msg);
  } else {
    const wrap = document.createElement("div");
    wrap.className = "daily-table-wrap";
    const table = document.createElement("table");
    table.className = "daily-table";
    table.setAttribute("aria-label", "日別の学習記録");
    const head = table.createTHead().insertRow();
    for (const label of ["日付", "問題数", "正解", "不正解", "正答率"]) {
      const th = document.createElement("th");
      th.scope = "col";
      th.textContent = label;
      head.append(th);
    }
    const body = table.createTBody();
    for (const [day, d] of entries) {
      const row = body.insertRow(),
        n = d.right + d.wrong,
        pct = n ? Math.round((d.right / n) * 100) : 0;
      const date = document.createElement("th");
      date.scope = "row";
      date.textContent = day;
      row.append(date);
      for (const [value, cls] of [
        [n, ""],
        [d.right, "daily-right"],
        [d.wrong, "daily-wrong"],
      ]) {
        const td = row.insertCell();
        if (cls) {
          const pill = document.createElement("span");
          pill.className = cls;
          pill.textContent = value;
          td.append(pill);
        } else td.textContent = value;
      }
      const td = row.insertCell(),
        text = document.createElement("strong"),
        bar = document.createElement("span"),
        fill = document.createElement("span");
      text.textContent = n ? `${pct}%` : "—";
      bar.className = "daily-bar";
      bar.setAttribute("aria-hidden", "true");
      fill.style.width = `${n ? (d.right / n) * 100 : 0}%`;
      bar.append(fill);
      td.append(text, bar);
    }
    wrap.append(table);
    days.append(wrap);
    if (body.rows.length > 7) {
      const resize = () => {
        if (!wrap.isConnected || !wrap.clientWidth) return;
        wrap.style.maxHeight = `${table.tHead.getBoundingClientRect().height + [...body.rows].slice(0, 7).reduce((h, row) => h + row.getBoundingClientRect().height, 0) + 2}px`;
      };
      if (typeof ResizeObserver !== "undefined") {
        const observer = new ResizeObserver(resize);
        observer.observe(table);
        wrap._historyObserver = observer;
      }
      resize();
    }
  }
  renderMastery();
}
function dayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
// Japanese answer comparison only: unify kana script, round-parenthesis width and optional leading grammar markers.
function normalizeJapanese(value) {
  return value
    .trim()
    .normalize("NFC")
    .replace(/[ァ-ヶヽヾ]/g, (ch) =>
      String.fromCharCode(ch.charCodeAt(0) - 0x60),
    )
    .replace(/（/g, "(")
    .replace(/）/g, ")")
    .replace(/［/g, "[")
    .replace(/］/g, "]")
    .replace(/^[〜～~\-－]+\s*/u, "");
}
function variantMap(pairs) {
  const parents = new Map();
  function root(x) {
    while (parents.has(x) && parents.get(x) !== x) x = parents.get(x);
    return x;
  }
  for (const [left, right] of pairs) {
    const a = normalizeJapanese(left),
      b = normalizeJapanese(right);
    if (!a || !b) continue;
    const r = root(a),
      t = root(b);
    if (r !== t) parents.set(t, r);
  }
  return (x) => root(x);
}
function validateVariants(pairs) {
  if (!Array.isArray(pairs)) throw Error("表記揺れ辞書の形式が不正です");
  return pairs.map((p) => {
    if (
      !Array.isArray(p) ||
      p.length !== 2 ||
      !p.every((x) => typeof x === "string" && x.trim() && !x.includes("、"))
    )
      throw Error("辞書は1つの訳につき1組（「、」なし）で登録してください");
    return p.map((x) => x.trim());
  });
}
function variantPairs() {
  return [...DEFAULT_VARIANTS, ...(state.variants || [])];
}
// Expand only unambiguous one-kanji alternatives: 下[降]りてくる.
// Other bracketed notes remain literal, not optional.
function meaningOptions(value, canonical) {
  const text = normalizeJapanese(value),
    options = new Set([text]);
  const pattern = /(\p{Script=Han})\[(\p{Script=Han})\]/u;
  const queue = [text];
  while (queue.length) {
    const current = queue.pop(),
      m = pattern.exec(current);
    if (!m) continue;
    for (const ch of [m[1], m[2]]) {
      const next =
        current.slice(0, m.index) + ch + current.slice(m.index + m[0].length);
      if (!options.has(next)) {
        options.add(next);
        queue.push(next);
      }
    }
    if (options.size > 256) break; // bound expansion for malformed or unusually long entries
  }
  return new Set([...options].map(canonical));
}
function splitMeanings(value) {
  return value
    .split(/[、,，\n]+/)
    .map((v) => v.trim())
    .filter(Boolean);
}
function matchMeanings(actual, target, mode = "all") {
  const canonical = variantMap(variantPairs());
  const a = splitMeanings(actual).map((v) => canonical(normalizeJapanese(v)));
  const b = splitMeanings(target).map((v) => meaningOptions(v, canonical));
  if (!a.length || !b.length) return false;
  if (mode === "any") return a.some((v) => b.some((options) => options.has(v)));
  if (a.length !== b.length || a.some((v) => !v)) return false;
  // One-to-one matching keeps duplicates and required meaning counts intact.
  const assigned = Array(b.length).fill(-1);
  function assign(i, seen) {
    for (let j = 0; j < b.length; j++) {
      if (seen.has(j) || !b[j].has(a[i])) continue;
      seen.add(j);
      if (assigned[j] === -1 || assign(assigned[j], seen)) {
        assigned[j] = i;
        return true;
      }
    }
    return false;
  }
  return a.every((_, i) => assign(i, new Set()));
}
function renderVariants() {
  $("variantCount").textContent =
    `標準辞書 ${DEFAULT_VARIANTS.length}組 / 追加辞書 ${(state.variants || []).length}組`;
}
$("variantForm").onsubmit = (e) => {
  e.preventDefault();
  try {
    const pairs = validateVariants([
      [$("variantCanonical").value, $("variantAlias").value],
    ]);
    if (save({ ...state, variants: [...(state.variants || []), ...pairs] })) {
      e.target.reset();
      renderVariants();
    }
  } catch (err) {
    alert(err.message);
  }
};
$("variantCsv").onchange = async (e) => {
  try {
    const file = e.target.files[0];
    if (!file) return;
    const rows = parseCSV(await file.text()),
      head = rows.shift()?.map((x) => x.trim().toLowerCase());
    if (!head || !head.includes("canonical") || !head.includes("variant"))
      throw Error("見出しは canonical,variant にしてください");
    const pairs = validateVariants(
      rows.map((r) => [
        r[head.indexOf("canonical")],
        r[head.indexOf("variant")],
      ]),
    );
    const uniquePairs = [
      ...new Map(
        [...(state.variants || []), ...pairs].map((p) => [
          JSON.stringify(p),
          p,
        ]),
      ).values(),
    ];
    if (save({ ...state, variants: uniquePairs })) {
      renderVariants();
      alert(`${pairs.length}組を読み込みました`);
    }
  } catch (err) {
    alert(err.message);
  } finally {
    e.target.value = "";
  }
};
$("variantExport").onclick = () =>
  download(
    "japanese_variants.csv",
    "\uFEFFcanonical,variant\r\n" +
      variantPairs()
        .map((p) => p.map(esc).join(","))
        .join("\r\n"),
    "text/csv;charset=utf-8",
  );
$("variantReset").onclick = () => {
  if (
    confirm("追加辞書のみ削除しますか？ 標準辞書は残ります。") &&
    save({ ...state, variants: [] })
  )
    renderVariants();
};
function isExactAnswer(input, expected, dir, mode = "all") {
  const actual = input.trim().normalize("NFC"),
    target = expected.trim().normalize("NFC");
  if (!actual) return false;
  if (dir === "ja") return actual === target;
  return matchMeanings(actual, target, mode);
}
function groupQuestions(items, words) {
  const groups = new Map(),
    seen = new Set();
  for (const w of words) {
    const k = w.korean.normalize("NFC");
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(w);
  }
  return items.filter((item) => {
    if (item.dir !== "ko") return true;
    const k = item.w.korean.normalize("NFC");
    if (seen.has(k)) return false;
    seen.add(k);
    item.members = groups.get(k);
    item.meanings = [
      ...new Set(item.members.flatMap((w) => splitMeanings(w.japanese))),
    ];
    return true;
  });
}
function expectedFor(item) {
  return item.dir === "ko" ? item.meanings.join("、") : item.w.korean;
}
let quizMode = "any";
$("answerMode").onchange = () => {
  try {
    localStorage.setItem(KEY + ":mode", $("answerMode").value);
    window.hanSync?.changed();
  } catch {}
};
try {
  $("answerMode").value =
    localStorage.getItem(KEY + ":mode") === "all" ? "all" : "any";
} catch {}
function show() {
  const item = quiz[pos];
  if (!item) return;
  graded = false;
  const field = item.dir === "ko" ? "korean" : "japanese";
  $("word").textContent = item.w[field];
  $("multiStar").hidden = item.dir !== "ko" || item.meanings.length < 2;
  $("activeMode").textContent =
    item.dir === "ko"
      ? quizMode === "all"
        ? "完全一致モード"
        : "通常モード"
      : "";
  $("word").lang = field === "korean" ? "ko" : "ja";
  $("side").textContent = "問題";
  $("progress").textContent = `${pos + 1} / ${quiz.length}　No.${item.w.id}`;
  $("bar").max = quiz.length;
  $("bar").value = pos;
  $("score").textContent = `正解 ${correct} / 不正解 ${wrong}`;
  $("answer").value = "";
  $("answer").disabled = false;
  $("answer").lang = item.dir === "ko" ? "ja" : "ko";
  $("answerLabel").textContent =
    item.dir === "ko"
      ? "日本語で回答（複数の訳は「、」で区切る）"
      : "ハングルで回答";
  $("answer").placeholder =
    item.dir === "ko" ? "日本語訳を入力" : "한국어 입력";
  $("feedback").textContent = "";
  $("checkAnswer").disabled = false;
  $("nextAnswer").hidden = true;
}
$("start").onclick = () => {
  const from = $("from").value ? Number($("from").value) : 1,
    to = $("to").value ? Number($("to").value) : Infinity;
  if (
    from < 1 ||
    to < from ||
    !Number.isInteger(from) ||
    (to !== Infinity && !Number.isInteger(to))
  ) {
    alert("範囲を確認してください");
    return;
  }
  const dir = $("direction").value,
    filter = $("masterFilter").value;
  const eligible = (w, d) => {
    const m = mastery(w, d),
      st = directional(w, d);
    return (
      (!$("weak").checked ||
        (st.right + st.wrong
          ? st.last === "wrong"
          : state.stats[key(w)]?.last === "wrong")) &&
      (filter === "all" ||
        (filter === "low" && m <= 50) ||
        (filter === "notFull" && m < 100) ||
        (filter === "new" && !studied(w, d)))
    );
  };
  let items = state.words
    .filter(
      (w) =>
        (!$("studyLabel").value || w.label === $("studyLabel").value) &&
        (!$("deck").value || w.category === $("deck").value) &&
        w.id >= from &&
        w.id <= to,
    )
    .sort((a, b) => a.id - b.id)
    .flatMap((w) => {
      const ds = (dir === "random" ? ["ko", "ja"] : [dir]).filter((d) =>
        eligible(w, d),
      );
      if (!ds.length) return [];
      return [
        { w, dir: ds[Math.floor(Math.random() * ds.length)], seen: false },
      ];
    });
  items = groupQuestions(items, state.words);
  quizMode = $("answerMode").value;
  if (!items.length) {
    stopQuiz();
    $("result").textContent = "対象の単語がありません。";
    return;
  }
  if ($("lowFirst").checked)
    items.sort((a, b) => mastery(a.w, a.dir) - mastery(b.w, b.dir));
  else if ($("shuffle").checked)
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
  quiz = items;
  mistakes = [];
  $("resultPanel").hidden = true;
  pos = correct = wrong = 0;
  graded = false;
  $("result").textContent = "";
  setStudyScreen(true);
  $("quiz").hidden = false;
  show();
  $("quiz").scrollIntoView({ block: "start" });
};
function returnToStudy() {
  stopQuiz();
  $("start").focus();
  $("studySetup").scrollIntoView({ block: "start" });
}
$("backStudy").onclick = () => {
  if (
    !confirm(
      window.hanT(
        "学習を終了して設定に戻りますか？採点済みの記録は保存されます。",
      ),
    )
  )
    return;
  returnToStudy();
};
$("backResult").onclick = returnToStudy;
$("answerForm").onsubmit = (e) => {
  e.preventDefault();
  const item = quiz[pos];
  if (!item || graded) return;
  const input = $("answer").value;
  const expected = expectedFor(item);
  grade(isExactAnswer(input, expected, item.dir, quizMode), expected, input);
};
function grade(ok, expected, input) {
  const item = quiz[pos];
  if (!item || graded) return;
  const day = dayKey(),
    d = state.days[day] || { right: 0, wrong: 0 },
    stats = { ...state.stats };
  for (const w of item.members || [item.w]) {
    const k = key(w),
      s = stats[k] || { right: 0, wrong: 0, streak: 0 },
      ds = directional(w, item.dir);
    const rowOk =
      item.dir === "ko" && quizMode === "any"
        ? splitMeanings(w.japanese).every((m) => matchMeanings(input, m, "any"))
        : ok;
    const directions = {
      ...s.directions,
      [item.dir]: {
        right: ds.right + Number(rowOk),
        wrong: ds.wrong + Number(!rowOk),
        streak: rowOk ? ds.streak + 1 : 0,
        last: rowOk ? "right" : "wrong",
      },
    };
    stats[k] = {
      right: s.right + Number(rowOk),
      wrong: s.wrong + Number(!rowOk),
      streak: rowOk ? s.streak + 1 : 0,
      last: rowOk ? "right" : "wrong",
      directions,
    };
  }
  const next = {
    ...state,
    stats,
    days: {
      ...state.days,
      [day]: { right: d.right + Number(ok), wrong: d.wrong + Number(!ok) },
    },
  };
  if (!save(next)) return;
  graded = true;
  if (ok) correct++;
  else {
    wrong++;
    mistakes.push({
      id: item.w.id,
      category: item.w.category,
      question: item.w[item.dir === "ko" ? "korean" : "japanese"],
      expected,
      input,
    });
  }
  $("feedback").textContent =
    `${ok ? "正解！" : "不正解"}\nあなたの回答：${input || "（未回答）"}\n正解：${expected}`;
  $("answer").disabled = true;
  $("checkAnswer").disabled = true;
  $("nextAnswer").hidden = false;
  $("nextAnswer").textContent =
    pos + 1 === quiz.length ? "結果を見る" : "次の問題";
  $("bar").value = pos + 1;
  $("score").textContent = `正解 ${correct} / 不正解 ${wrong}`;
  renderHistory();
}
function renderResult() {
  const total = correct + wrong,
    pct = total ? Math.round((correct / total) * 100) : 0;
  $("result").textContent = "";
  const pie = $("resultPie"),
    track = $("resultTrack"),
    arc = $("resultArc");
  // A full circle is always present, including 100% and 0% endpoints.
  pie.dataset.result = !total
    ? "empty"
    : !wrong
      ? "all-correct"
      : !correct
        ? "all-wrong"
        : "mixed";
  arc.style.display = correct > 0 && wrong > 0 ? "" : "none";
  const circumference = 2 * Math.PI * 41;
  arc.setAttribute(
    "stroke-dasharray",
    `${total ? (circumference * correct) / total : 0} ${circumference}`,
  );
  $("resultPie").setAttribute(
    "aria-label",
    `正解 ${correct}問、不正解 ${wrong}問、正答率 ${pct}%`,
  );
  $("resultPct").textContent = pct + "%";
  $("resultRight").textContent = `正解 ${correct}問`;
  $("resultWrong").textContent = `不正解 ${wrong}問`;
  $("resultTotal").textContent = `全${total}問 / 正答率 ${pct}%`;
  const list = $("mistakeList");
  list.replaceChildren();
  $("mistakeTitle").textContent = `不正解問題（${mistakes.length}問）`;
  if (!mistakes.length) {
    const p = document.createElement("li");
    p.textContent = "全問正解！ 수고했어요!";
    list.append(p);
  }
  for (const m of mistakes) {
    const row = document.createElement("li");
    row.className = "mistake";
    const meta = document.createElement("small");
    meta.textContent = `${m.category} / No.${m.id}`;
    row.append(meta);
    for (const [label, value] of [
      ["問題", m.question],
      ["正解", m.expected],
      ["あなたの回答", m.input || "（未回答）"],
    ]) {
      const line = document.createElement("div"),
        name = document.createElement("span"),
        text = document.createElement("strong");
      name.textContent = label;
      text.textContent = value;
      line.append(name, text);
      row.append(line);
    }
    list.append(row);
  }
  $("resultPanel").hidden = false;
  $("resultPanel").scrollIntoView({ block: "start" });
}
$("nextAnswer").onclick = () => {
  if (!graded || !quiz[pos]) return;
  pos++;
  if (pos >= quiz.length) {
    $("quiz").hidden = true;
    renderResult();
    quiz = [];
  } else {
    show();
    $("answer").focus();
  }
};
$("csv").onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const ws = wordsFromCSV(await f.text());
    if (!ws.length) throw Error("単語がありません");
    const replace = $("importMode").value === "replace";
    if (replace && !confirm("全単語と学習記録を上書きしますか？")) return;
    const words = unique(replace ? ws : [...state.words, ...ws]);
    const stats = replace ? {} : { ...state.stats };
    if (!replace) {
      const old = new Map(state.words.map((w) => [key(w), w]));
      for (const w of ws) {
        const prior = old.get(key(w));
        if (
          prior &&
          (prior.korean !== w.korean || prior.japanese !== w.japanese)
        )
          delete stats[key(w)];
      }
    }
    if (save({ ...state, words, stats, days: replace ? {} : state.days })) {
      stopQuiz();
      refresh();
      $("importStatus").textContent =
        `${ws.length}件読み込みました。全${words.length}件。`;
    }
  } catch (err) {
    $("importStatus").textContent = err.message;
  } finally {
    e.target.value = "";
  }
};
function clearEditor() {
  editing = null;
  $("editor").reset();
}
$("clearEdit").onclick = clearEditor;
$("editor").onsubmit = (e) => {
  e.preventDefault();
  try {
    const w = validate({
        id: $("eid").value,
        korean: $("eko").value,
        japanese: $("eja").value,
        category: $("ecat").value,
        label: $("elabel").value,
      }),
      k = key(w);
    if (
      state.words.some((x) => key(x) === k) &&
      editing !== k &&
      !confirm("同じ分類・番号の単語を上書きしますか？")
    )
      return;
    const stats = { ...state.stats };
    if (editing && editing !== k) delete stats[editing];
    const prior = state.words.find((x) => key(x) === k);
    if (prior && (prior.korean !== w.korean || prior.japanese !== w.japanese))
      delete stats[k];
    if (
      save({
        ...state,
        words: unique([...state.words.filter((x) => key(x) !== editing), w]),
        stats,
      })
    ) {
      clearEditor();
      stopQuiz();
      refresh();
    }
  } catch (err) {
    alert(err.message);
  }
};
$("toggleWords").onclick = () => setWordsExpanded(!wordsExpanded);
$("search").oninput = () => {
  limit = 50;
  renderList();
};
$("more").onclick = () => {
  limit += 50;
  renderList();
};
function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type })),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const esc = (v) => '"' + String(v).replaceAll('"', '""') + '"';
$("exportCsv").onclick = () =>
  download(
    "words.csv",
    "\uFEFFid,korean,japanese,category,label\r\n" +
      state.words
        .map((w) =>
          [w.id, w.korean, w.japanese, w.category, w.label].map(esc).join(","),
        )
        .join("\r\n"),
    "text/csv;charset=utf-8",
  );
$("backup").onclick = () =>
  download(
    `hanwords-${dayKey()}.json`,
    JSON.stringify({ version: 4, ...state }, null, 2),
    "application/json",
  );
function readState(raw) {
  if (!raw || !Array.isArray(raw.words) || !raw.stats || !raw.days)
    throw Error("バックアップ形式が不正です");
  const words = unique(raw.words.map((w) => validate(w, true))),
    stats = {},
    days = {};
  const nonneg = (n) => Number.isSafeInteger(n) && n >= 0;
  for (const w of words) {
    const k = key(w),
      s = raw.stats[k];
    if (
      s &&
      [s.right, s.wrong, s.streak].every(nonneg) &&
      ["right", "wrong"].includes(s.last)
    ) {
      const directions = {};
      for (const dir of ["ko", "ja"]) {
        const d = s.directions?.[dir];
        if (
          d &&
          [d.right, d.wrong, d.streak].every(nonneg) &&
          ["right", "wrong"].includes(d.last)
        )
          directions[dir] = d;
      }
      stats[k] = { ...s, directions };
    }
  }
  for (const [k, d] of Object.entries(raw.days)) {
    if (
      /^\d{4}-\d{2}-\d{2}$/.test(k) &&
      d &&
      nonneg(d.right) &&
      nonneg(d.wrong)
    )
      days[k] = d;
  }
  return { words, stats, days, variants: validateVariants(raw.variants || []) };
}
$("restore").onchange = async (e) => {
  try {
    const f = e.target.files[0];
    if (!f) return;
    const next = readState(JSON.parse(await f.text()));
    if (confirm("現在の単語と学習記録を上書きしますか？") && save(next)) {
      stopQuiz();
      refresh();
      alert("復元しました");
    }
  } catch (err) {
    alert(err.message);
  } finally {
    e.target.value = "";
  }
};
$("resetHistory").onclick = () => {
  if (
    confirm("学習記録をすべて初期化しますか？") &&
    save({ ...state, stats: {}, days: {} })
  ) {
    stopQuiz();
    refresh();
  }
};
for (const b of document.querySelectorAll("nav button"))
  b.onclick = () => {
    for (const x of document.querySelectorAll("nav button")) {
      x.classList.toggle("active", x === b);
      $(x.dataset.tab).hidden = x !== b;
    }
    if (b.dataset.tab === "history") renderHistory();
  };
async function init() {
  refresh();
  document.querySelector("nav button").click();
  if ("serviceWorker" in navigator)
    navigator.serviceWorker.register("./sw.js").catch(() => {});
}
window.hanReady = init();
window.hanBridge = {
  get: () => ({
    data: state,
    mode: $("answerMode").value,
    language: window.hanLanguage.get(),
  }),
  apply: (payload) => {
    if (!KEY) throw Error("No active account");
    const next = readState(payload.data);
    if (payload.language) window.hanLanguage.set(payload.language);
    localStorage.setItem(KEY, JSON.stringify(next));
    state = next;
    $("answerMode").value = payload.mode === "all" ? "all" : "any";
    localStorage.setItem(KEY + ":mode", $("answerMode").value);
    stopQuiz();
    refresh();
  },
  open: (uid) => {
    historyMonth = dayKey().slice(0, 7);
    $("studyLabel").value = "";
    $("masterLabel").value = "";
    KEY = "hanwords-v3:" + uid;
    const raw = localStorage.getItem(KEY);
    state = raw
      ? readState(JSON.parse(raw))
      : { words: [], stats: {}, days: {}, variants: [] };
    $("answerMode").value =
      localStorage.getItem(KEY + ":mode") === "all" ? "all" : "any";
    stopQuiz();
    clearEditor();
    setWordsExpanded(false);
    refresh();
  },
  close: (purge = false) => {
    if (purge && KEY) {
      localStorage.removeItem(KEY);
      localStorage.removeItem(KEY + ":mode");
    }
    KEY = null;
    state = { words: [], stats: {}, days: {}, variants: [] };
    stopQuiz();
    clearEditor();
    setWordsExpanded(false);
    refresh();
  },
  busy: () => quiz.length > 0,
  backup: () => $("backup").click(),
};
