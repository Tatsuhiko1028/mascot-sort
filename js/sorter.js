/*
 * 推しランキング用ソーター
 *
 * 「誰が誰より好きか」の回答を積み上げ、上位 topN 人の順位が確定するまで質問する。
 *
 * ■ 質問の組み方（少ない質問数で、自然に見えること）
 *  質問数は固定ではなく、ベストNの順位が確定した時点で終わる。
 *  1) 最初の一巡: まだ一度も出ていない人を、4人ずつ（端数は3人）で出す
 *  2) 一巡後: 「上位争いの人」（まだ誰にも負けていない人）を中心に組む。
 *     上位を決めるのに役立つ比較だけを聞くので、質問数が少なくて済む。
 *     上位争いが4人に満たないときだけ、空いた枠を「次に上位に近い人」で埋める
 *  3) 直前に選ばれなかった人は次の質問に出さない（選ばれた人は勝ち残りとして続けて出てよい）。
 *     直近3問で一緒に選ばれなかった人どうしも、同じ質問には並べない
 *  4) 1つの質問に並べるのは、まだ上下が決まっていない人どうしだけ（答えが矛盾しない）
 *  例外: 3〜4人で「同じぐらい好き」と言われたときは、その中の2人を続けて聞き直す
 *
 * ■ 回答の種類 (history の t)
 *  p : 表示した中から選んだ人 > 選ばなかった人
 *  t : 2人が同じぐらい好き → 結果で隣り合えば同率
 *  s : 3〜4人で決められない → 次にその中の2人を聞く
 * 回答履歴から毎回状態を作り直すので、「ひとつ戻る」は履歴を1件消すだけ。
 */
(function (global) {
  'use strict';

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const pairKey = (a, b) => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);

  class Sorter {
    /**
     * @param {string[]} ids 対象キャラの id
     * @param {{topN?:number, maxChoices?:number, seed?:number, history?:Array}} opt
     */
    constructor(ids, opt = {}) {
      this.topN = Math.min(opt.topN || 10, ids.length);
      this.maxChoices = opt.maxChoices || 4;
      this.seed = opt.seed || 1;
      const rnd = mulberry32(this.seed);
      this.ids = ids.slice();
      for (let i = this.ids.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        [this.ids[i], this.ids[j]] = [this.ids[j], this.ids[i]];
      }
      this.order = new Map(this.ids.map((id, i) => [id, i]));
      this.history = (opt.history || []).filter((h) =>
        ['p', 't', 's'].includes(h.t) && h.shown.every((id) => this.order.has(id)));
      this._recompute();
    }

    get count() { return this.history.length; }

    /** 表示中の選択肢から選ぶ (indexes は current の添字) */
    choose(indexes) {
      const shown = this.current.map((g) => g[0]);
      this.history.push({ t: 'p', shown, picked: indexes.map((i) => shown[i]) });
      this._recompute();
    }

    /** 「同じぐらい好き」 */
    same() {
      const shown = this.current.map((g) => g[0]);
      this.history.push({ t: shown.length === 2 ? 't' : 's', shown });
      this._recompute();
    }

    undo() {
      if (!this.history.length) return false;
      this.history.pop();
      this._recompute();
      return true;
    }

    _recompute() {
      const ids = this.ids;
      const K = this.topN;
      const m = this.maxChoices;
      const H = this.history;

      // --- 回答から「上下関係」を作る
      const worse = new Map(ids.map((id) => [id, new Set()]));
      const eq = new Set();
      for (const h of H) {
        if (h.t === 'p') {
          const picked = new Set(h.picked);
          for (const w of h.picked) for (const l of h.shown) if (!picked.has(l)) worse.get(w).add(l);
        } else if (h.t === 't') {
          // 同率: 並びを決めるために仮の上下を付け、結果表示で同率にする
          worse.get(h.shown[0]).add(h.shown[1]);
          eq.add(pairKey(h.shown[0], h.shown[1]));
        }
      }

      // --- 推移的に「下」にいる人
      const below = new Map();
      const visit = (c) => {
        if (below.has(c)) return below.get(c);
        const set = new Set();
        below.set(c, set);
        for (const d of worse.get(c)) {
          set.add(d);
          for (const e of visit(d)) set.add(e);
        }
        return set;
      };
      for (const c of ids) visit(c);
      const above = new Map(ids.map((c) => [c, new Set()]));
      for (const c of ids) for (const d of below.get(c)) above.get(d).add(c);

      // --- ベストN に入る可能性がある人だけ残し、上から順に確定させる
      const remaining = new Set(ids.filter((c) => above.get(c).size < K));
      const placedList = [];
      let frontier = [];
      while (remaining.size && placedList.length < K) {
        frontier = [...remaining].filter((c) =>
          ![...above.get(c)].some((a) => remaining.has(a)));
        if (frontier.length !== 1) break;
        placedList.push(frontier[0]);
        remaining.delete(frontier[0]);
        frontier = [];
      }

      // --- 結果（同率を反映）
      const ranking = [];
      placedList.forEach((id, i) => {
        const prev = placedList[i - 1];
        if (i > 0 && eq.has(pairKey(prev, id))) ranking[ranking.length - 1].ids.push(id);
        else ranking.push({ rank: i + 1, ids: [id] });
      });
      this.ranking = ranking;
      this.done = placedList.length >= K || remaining.size === 0;

      if (this.done) {
        this.current = null;
        this.progress = 1;
        return;
      }

      this.current = this._nextQuestion({ H, m, remaining, frontier, below, above })
        .map((id) => [id]);

      // --- 進捗の目安（残りの質問数を大まかに見積もる）
      const unplaced = Math.max(0, K - placedList.length - 1);
      const rest = Math.ceil((frontier.length - 1) / (m - 1)) * (m === 2 ? 1 : 1.6) +
        unplaced * (m === 2 ? 2.2 : 1.8);
      const n = H.length;
      this.progress = Math.min(0.97, n / (n + rest + 1));
    }

    _nextQuestion({ H, m, remaining, frontier, below, above }) {
      const incomparable = (a, b) => !below.get(a).has(b) && !below.get(b).has(a);
      const last = H[H.length - 1];

      // 例外: 3〜4人で決められなかった直後は、その中の2人を聞き直す
      if (last && last.t === 's') {
        const cand = last.shown.filter((c) => remaining.has(c));
        const pair = [];
        for (const c of cand) if (pair.every((x) => incomparable(x, c))) pair.push(c);
        if (pair.length >= 2) return pair.slice(0, 2);
      }

      const shownCount = new Map();
      for (const h of H) for (const id of h.shown) shownCount.set(id, (shownCount.get(id) || 0) + 1);
      const seen = (c) => shownCount.get(c) || 0;
      // 回答数ごとに決まる乱数（「ひとつ戻る」しても同じ質問になる）
      const rnd = mulberry32(this.seed + H.length * 7919);
      const jitter = new Map([...remaining].map((c) => [c, rnd()]));

      // 1) 最初の一巡: まだ出ていない人を順番に（1人だけ余らないよう人数をならす）
      const unseen = frontier.filter((c) => seen(c) === 0)
        .sort((a, b) => this.order.get(a) - this.order.get(b));
      if (unseen.length >= 2) {
        const groups = Math.ceil(unseen.length / m);
        return unseen.slice(0, Math.ceil(unseen.length / groups));
      }

      // 2) 上位争いの人を中心に組み、空いた枠だけ「次に上位に近い人」で埋める
      //    → 上位を決めるのに役立つ比較だけを聞くので、質問数が少なくなる
      // 直前に「選ばれなかった人」は次に出さない（選ばれた人は勝ち残りとして続けて出てよい）
      const recent = new Set(last ? last.shown.filter((c) => !(last.picked || []).includes(c)) : []);
      // 最近（直近3問）同じ質問で一緒に選ばれなかった人どうしは、しばらく同じ質問に並べない
      const lastLostQ = new Map();
      H.forEach((h, i) => h.shown.forEach((id) => {
        if (!(h.picked || []).includes(id)) lastLostQ.set(id, i);
      }));
      const togetherRecently = (a, b) => lastLostQ.has(a) &&
        lastLostQ.get(a) === lastLostQ.get(b) && lastLostQ.get(a) >= H.length - 3;
      const fset = new Set(frontier);
      // 上位争いどうしは、勝ち数が近い人を組ませる（トーナメントと同じで効率がよい）
      const tops = frontier.slice().sort((a, b) =>
        (recent.has(a) - recent.has(b)) ||
        (below.get(a).size - below.get(b).size) ||
        (jitter.get(a) - jitter.get(b)));
      const others = [...remaining].filter((c) => !fset.has(c)).sort((a, b) =>
        (recent.has(a) - recent.has(b)) ||
        (above.get(a).size - above.get(b).size) || // 上位に近い人を優先
        (seen(a) - seen(b)) ||
        (jitter.get(a) - jitter.get(b)));

      const pick = (natural) => {
        const chosen = [];
        const add = (pool, avoidRecent) => {
          for (const c of pool) {
            if (chosen.length >= m) break;
            if (chosen.includes(c)) continue;
            if (avoidRecent && recent.has(c)) continue;
            if (natural && chosen.some((x) => togetherRecently(x, c))) continue;
            if (chosen.every((x) => incomparable(x, c))) chosen.push(c);
          }
        };
        add(tops, natural);
        add(others, natural);
        return chosen;
      };
      let chosen = pick(true);
      if (chosen.length < 2) chosen = pick(false);
      // 表示位置で役割がわからないよう並びを混ぜる
      return chosen.sort((a, b) => jitter.get(a) - jitter.get(b));
    }
  }

  global.Sorter = Sorter;
})(typeof window !== 'undefined' ? window : globalThis);
