/*
 * 推しランキング用ソーター
 *
 * 「誰が誰より好きか」の回答を積み上げ、上位 topN 人の順位が確定するまで質問する。
 * 選択肢には毎回1人ずつ表示する（同率の人をまとめて1枚にはしない）。
 *
 * 回答の種類 (history の t)
 *  p : 表示した中から選んだ人 > 選ばなかった人
 *      じっくりモードでは、選ばなかった人どうし（2人選んだときは選んだ2人どうしも）を続けて比べる
 *  t : 2人が同じぐらい好き → 結果で隣り合えば同率
 *  s : 3〜4人で決められない → 次から少ない人数に分けて聞く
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
     * @param {{topN?:number, maxChoices?:number, seed?:number, history?:Array, thorough?:boolean}} opt
     */
    constructor(ids, opt = {}) {
      this.topN = Math.min(opt.topN || 10, ids.length);
      this.maxChoices = opt.maxChoices || 4;
      this.thorough = opt.thorough !== false;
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
      this.history.push({ t: 'p', shown, picked: indexes.map((i) => shown[i]), q: this.currentSrc });
      this._recompute();
    }

    /** 「同じぐらい好き」 */
    same() {
      const shown = this.current.map((g) => g[0]);
      this.history.push({ t: shown.length === 2 ? 't' : 's', shown, q: this.currentSrc });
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

      // --- 回答から「上下関係」を作る
      const worse = new Map(ids.map((id) => [id, new Set()]));
      const eq = new Set();
      const followUps = []; // 続けて比べたい組
      this.history.forEach((h, hi) => {
        if (h.t === 'p') {
          const picked = new Set(h.picked);
          const losers = h.shown.filter((x) => !picked.has(x));
          for (const w of h.picked) for (const l of losers) worse.get(w).add(l);
          if (this.thorough) {
            if (losers.length >= 2) followUps.push({ ids: losers, max: this.maxChoices, split: false, from: hi });
            if (h.picked.length >= 2) followUps.push({ ids: h.picked, max: 2, split: false, from: hi });
          }
        } else if (h.t === 't') {
          // 同率: 並びを決めるために仮の上下を付け、結果表示で同率にする
          worse.get(h.shown[0]).add(h.shown[1]);
          eq.add(pairKey(h.shown[0], h.shown[1]));
        } else if (h.t === 's') {
          followUps.push({ ids: h.shown, max: 2, split: true, from: hi }); // 決められないときは2人ずつ
        }
      });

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

      // --- 次の質問
      // 元サイトと同じ流れにする:
      //  1) まず全員を一通り（4人ずつ）比べる
      //  2) その後は「勝ち残りどうし」と「どこかの組の負けた人どうし」を交互に出す。
      //     負けた人どうしは直後には出さず、待っている組の中から選ぶ
      //  ※「同じぐらい好き」で決められなかった組だけは、すぐに2人ずつ聞き直す
      const m = this.maxChoices;
      const shownOnce = new Set(this.history.flatMap((h) => h.shown));
      const pending = followUps
        .map((f) => {
          const cand = f.ids.filter((c) => remaining.has(c));
          const tops = cand.filter((c) => !cand.some((d) => d !== c && below.get(d).has(c)));
          return { tops: tops.slice(0, Math.min(m, f.max)), split: f.split, from: f.from };
        })
        .filter((f) => f.tops.length >= 2);
      const byWins = (a, b) =>
        below.get(a).size - below.get(b).size || this.order.get(a) - this.order.get(b);
      // 人数が割り切れないときも 1人だけ余らないよう、組の人数をならす
      const evenSlice = (list) => {
        const groups = Math.ceil(list.length / m);
        return list.slice(0, Math.ceil(list.length / groups));
      };
      const last = this.history[this.history.length - 1];
      const lastSrc = last ? last.q : null;
      const unplayed = frontier.filter((c) => !shownOnce.has(c)).sort(byWins);
      const split = [...pending].reverse().find((f) => f.split);

      let next = null;
      let src = 'f';
      if (split) {
        next = split.tops; src = 'u';
      } else if (unplayed.length >= 2) {
        next = evenSlice(unplayed); src = 'r';
      } else if (lastSrc === 'f' && pending.length) {
        // 待っている組からランダムに1つ（回答数で決まるので「ひとつ戻る」しても同じ）
        // 直前に答えた組の残りは、ほかに待っている組があれば後回し
        const recent = this.history.length - 2;
        const pool = pending.some((f) => f.from < recent) ? pending.filter((f) => f.from < recent) : pending;
        const rnd = mulberry32(this.seed + this.history.length * 7919);
        next = pool[Math.floor(rnd() * pool.length)].tops; src = 'u';
      } else {
        next = evenSlice([...frontier].sort(byWins)); src = 'f';
      }
      this.currentSrc = src;
      this.current = next.map((id) => [id]);

      // --- 進捗の目安（残りの質問数を大まかに見積もる）
      const unplaced = Math.max(0, K - placedList.length - 1);
      const perRound = this.thorough ? (m === 2 ? 1 : 2.2) : 1;
      const rest = Math.ceil((frontier.length - 1) / (m - 1)) * perRound +
        unplaced * (m === 2 ? 2.2 : 1.6);
      const n = this.history.length;
      this.progress = Math.min(0.97, n / (n + rest + 1));
    }
  }

  global.Sorter = Sorter;
})(typeof window !== 'undefined' ? window : globalThis);
