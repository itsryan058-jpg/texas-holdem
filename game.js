'use strict';
const crypto = require('crypto');

const START = 1000, SB = 10, BB = 20, MAXP = 8;
const HAND_NAMES = ['高牌', '一对', '两对', '三条', '顺子', '同花', '葫芦', '四条', '同花顺'];
const cRank = c => c % 13 + 2;
const cSuit = c => Math.floor(c / 13);

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function eval5(cs) {
  const rs = cs.map(cRank).sort((a, b) => b - a);
  const flush = cs.every(c => cSuit(c) === cSuit(cs[0]));
  let sh = 0;
  if (new Set(rs).size === 5) {
    if (rs[0] - rs[4] === 4) sh = rs[0];
    else if (rs[0] === 14 && rs[1] === 5 && rs[2] === 4 && rs[3] === 3 && rs[4] === 2) sh = 5;
  }
  const cnt = {};
  rs.forEach(r => cnt[r] = (cnt[r] || 0) + 1);
  const g = Object.entries(cnt).map(([r, n]) => [n, +r]).sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  const ks = g.map(x => x[1]);
  if (sh && flush) return [8, sh];
  if (g[0][0] === 4) return [7, ...ks];
  if (g[0][0] === 3 && g[1][0] === 2) return [6, ...ks];
  if (flush) return [5, ...rs];
  if (sh) return [4, sh];
  if (g[0][0] === 3) return [3, ...ks];
  if (g[0][0] === 2 && g[1][0] === 2) return [2, ...ks];
  if (g[0][0] === 2) return [1, ...ks];
  return [0, ...rs];
}
function cmp(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] || 0) - (b[i] || 0);
    if (d) return d;
  }
  return 0;
}
function best7(cs) {
  let best = null;
  const n = cs.length;
  (function rec(st, pick) {
    if (pick.length === 5) {
      const s = eval5(pick.map(i => cs[i]));
      if (!best || cmp(s, best) > 0) best = s;
      return;
    }
    for (let i = st; i < n; i++) { pick.push(i); rec(i + 1, pick); pick.pop(); }
  })(0, []);
  return best;
}
function handName(s) { return (s[0] === 8 && s[1] === 14) ? '皇家同花顺' : HAND_NAMES[s[0]]; }

function mkPlayer(name) {
  return { name, pid: crypto.randomBytes(3).toString('hex').toUpperCase(), chips: START, hand: [], folded: false, allIn: false, bet: 0, totalBet: 0, acted: false, inHand: false, shown: false, won: 0, desc: '' };
}

function createGame(hostName) {
  const S = {
    host: hostName, phase: 'lobby', handNo: 0, dealer: -1, sb: -1, bb: -1, turn: -1, turnId: 0,
    stage: 'lobby', board: [], deck: [], currentBet: 0, minRaise: BB, players: [], log: [], result: [], winner: '', lastAction: null
  };

  const log = s => { S.log.push(s); if (S.log.length > 40) S.log.shift(); };
  const canAct = p => p.inHand && !p.folded && !p.allIn;
  function nextFrom(idx, pred) {
    const ps = S.players, n = ps.length;
    for (let k = 1; k <= n; k++) {
      const i = ((idx + k) % n + n) % n;
      if (pred(ps[i])) return i;
    }
    return -1;
  }
  function pay(p, a) { const paid = Math.max(0, Math.min(Math.floor(Number(a) || 0), p.chips)); p.chips -= paid; p.bet += paid; p.totalBet += paid; if (p.chips === 0) p.allIn = true; }

  function addPlayer(name) {
    if (S.players.length >= MAXP) return false;
    S.players.push(mkPlayer(name));
    log(`${name} 加入了牌桌`);
    return true;
  }

  function removePlayer(name) {
    if (!['lobby', 'showdown', 'over'].includes(S.phase)) return false;
    const i = S.players.findIndex(p => p.name === name);
    if (i < 0) return false;
    S.players.splice(i, 1);
    if (S.host === name) S.host = S.players[0] ? S.players[0].name : '';
    log(`${name} 离开了牌桌`);
    return true;
  }

  function startHand() {
    const ps = S.players;
    ps.forEach(p => Object.assign(p, { hand: [], folded: false, allIn: false, bet: 0, totalBet: 0, acted: false, shown: false, won: 0, desc: '', score: null, inHand: p.chips > 0 }));
    const n = ps.filter(p => p.inHand).length;
    S.result = [];
    if (n < 2) {
      S.phase = 'over'; S.turn = -1;
      const w = ps.find(p => p.chips > 0);
      S.winner = w ? w.name : '';
      log(`游戏结束，${S.winner || '无人'} 获得全部筹码`);
      return;
    }
    S.handNo++; S.phase = 'playing'; S.stage = 'preflop'; S.board = []; S.lastAction = null;
    S.deck = shuffle([...Array(52).keys()]);
    S.dealer = nextFrom(S.dealer, p => p.inHand);
    for (let r = 0; r < 2; r++) ps.forEach(p => { if (p.inHand) p.hand.push(S.deck.pop()); });
    S.sb = n === 2 ? S.dealer : nextFrom(S.dealer, p => p.inHand);
    S.bb = nextFrom(S.sb, p => p.inHand);
    pay(ps[S.sb], SB); pay(ps[S.bb], BB);
    S.currentBet = Math.max(ps[S.sb].bet, ps[S.bb].bet);
    S.minRaise = BB;
    log(`—— 第 ${S.handNo} 局开始，庄家 ${ps[S.dealer].name} ——`);
    S.turn = S.bb;
    proceed();
  }

  function roundDone() {
    const act = S.players.filter(canAct);
    if (act.length === 0) return true;
    if (act.length === 1 && act[0].bet >= S.currentBet) return true;
    return act.every(p => p.acted && p.bet === S.currentBet);
  }
  function proceed() {
    const live = S.players.filter(p => p.inHand && !p.folded);
    if (live.length === 1) { settle(false); return; }
    if (roundDone()) { nextStage(); return; }
    S.turn = nextFrom(S.turn, canAct); S.turnId++;
  }
  function nextStage() {
    const ps = S.players;
    ps.forEach(p => { p.bet = 0; p.acted = false; });
    S.currentBet = 0; S.minRaise = BB;
    const order = ['preflop', 'flop', 'turn', 'river'];
    const i = order.indexOf(S.stage);
    if (i === 3) { settle(true); return; }
    S.stage = order[i + 1];
    if (S.stage === 'flop') S.board.push(S.deck.pop(), S.deck.pop(), S.deck.pop());
    else S.board.push(S.deck.pop());
    if (ps.filter(canAct).length <= 1) { nextStage(); return; }
    S.turn = nextFrom(S.dealer, canAct); S.turnId++;
  }

  function settle(reveal) {
    const ps = S.players;
    if (reveal) {
      ps.forEach(p => {
        if (p.inHand && !p.folded) { p.score = best7([...p.hand, ...S.board]); p.desc = handName(p.score); p.shown = true; }
      });
    }

    // Build side pots by contribution tiers. Folded players contribute chips,
    // but are never eligible to win a pot.
    const levels = [...new Set(ps.map(p => p.totalBet).filter(x => x > 0))].sort((a, b) => a - b);
    const won = {};
    let previous = 0;
    for (const level of levels) {
      const delta = level - previous;
      const contributors = ps.map((p, i) => ({ p, i })).filter(x => x.p.totalBet >= level);
      const pot = delta * contributors.length;
      const eligible = contributors.filter(x => x.p.inHand && !x.p.folded);
      previous = level;
      if (pot <= 0) continue;

      // A tier with no eligible player is an unmatched excess contribution.
      // Return it to its contributor rather than awarding chips to a folded player.
      if (!eligible.length) {
        // Defensive fallback for an impossible/inconsistent betting state:
        // return a single unmatched contribution, otherwise award the orphaned
        // layer to the sole remaining live player.
        if (contributors.length === 1) {
          const { p, i } = contributors[0]; p.chips += delta;
          won[i] = (won[i] || 0) + delta;
        } else {
          const survivor = ps.findIndex(p => p.inHand && !p.folded);
          if (survivor >= 0) { ps[survivor].chips += pot; won[survivor] = (won[survivor] || 0) + pot; }
        }
        continue;
      }

      let winners = [eligible[0].i];
      if (reveal && eligible.length > 1) {
        let best = null; winners = [];
        eligible.forEach(({ p, i }) => {
          const c = best ? cmp(p.score, best) : 1;
          if (c > 0) { best = p.score; winners = [i]; }
          else if (c === 0) winners.push(i);
        });
      }
      const share = Math.floor(pot / winners.length), remainder = pot % winners.length;
      winners.forEach((i, k) => {
        const amount = share + (k === 0 ? remainder : 0);
        ps[i].chips += amount;
        won[i] = (won[i] || 0) + amount;
      });
    }

    S.result = Object.keys(won).map(i => {
      const p = ps[i]; p.won = won[i];
      return `${p.name} 赢得 ${won[i]}${reveal ? `（${p.desc}）` : ''}`;
    });
    S.result.forEach(l => log(l));
    S.phase = 'showdown'; S.stage = 'showdown'; S.turn = -1; S.turnId++;
  }

  function applyAction(i, type, amount) {
    const ps = S.players, p = ps[i];
    if (!p || S.phase !== 'playing' || S.turn !== i) return false;
    let actionKind = '';
    if (type === 'fold') {
      actionKind = 'fold';
      p.folded = true; log(`${p.name} 弃牌`);
    } else if (type === 'call') {
      const need = Math.min(S.currentBet - p.bet, p.chips);
      actionKind = need === 0 ? 'check' : 'call';
      pay(p, need); p.acted = true;
      log(need === 0 ? `${p.name} 过牌` : `${p.name} 跟注 ${need}${p.allIn ? '（全下）' : ''}`);
    } else if (type === 'raise' || type === 'allin') {
      const maxTo = p.bet + p.chips;
      let to = type === 'allin' ? maxTo : Math.floor(Number(amount));
      if (!(to > 0)) return false;
      to = Math.min(to, maxTo);
      if (type === 'raise' && to < maxTo && to < S.currentBet + S.minRaise) return false;
      if (to <= S.currentBet) {
        const need = Math.min(S.currentBet - p.bet, p.chips);
        actionKind = need === 0 ? 'check' : 'call';
        pay(p, need); p.acted = true;
        log(need === 0 ? `${p.name} 过牌` : `${p.name} 跟注 ${need}${p.allIn ? '（全下）' : ''}`);
      } else {
        const diff = to - S.currentBet, first = S.currentBet === 0;
        actionKind = type === 'allin' ? 'allin' : (first ? 'bet' : 'raise');
        pay(p, to - p.bet);
        if (diff >= S.minRaise) { S.minRaise = diff; ps.forEach((q, j) => { if (j !== i) q.acted = false; }); }
        S.currentBet = to; p.acted = true;
        log(`${p.name} ${first ? '下注' : '加注到'} ${to}${p.allIn ? '（全下）' : ''}`);
      }
    } else return false;
    const labels = { fold: 'FOLD', allin: 'ALL IN', raise: 'RAISE', bet: 'BET', call: 'CALL', check: 'CHECK' };
    S.lastAction = { id: Date.now(), handNo: S.handNo, player: p.name, type: actionKind, label: labels[actionKind] || actionKind.toUpperCase() };
    proceed();
    return true;
  }

  function startGame() { if (S.phase === 'lobby' && S.players.length >= 2) { startHand(); return true; } return false; }
  function nextHand() { if (S.phase === 'showdown') { startHand(); return true; } return false; }
  function restartAll() {
    if (S.phase !== 'over') return false;
    S.players.forEach(p => { p.chips = START; });
    startHand();
    return true;
  }

  // 每个连接以不可变 pid 标识本人；仅本人收到真实底牌，其他玩家仍然脱敏。
  function viewForPid(selfPid, isOnline) {
    const ownPlayer = S.players.find(p => p.pid === selfPid);
    const v = Object.assign({}, S, { deck: undefined, log: S.log.slice(-40), selfPid: ownPlayer ? ownPlayer.pid : null });
    v.players = S.players.map(p => {
      const q = Object.assign({}, p);
      delete q.score;
      if (p.pid !== selfPid && !p.shown) q.hand = p.hand.map(() => -1);
      q.online = isOnline ? isOnline(p.name) : true;
      return q;
    });
    return v;
  }
  function viewFor(name, isOnline) {
    const ownPlayer = S.players.find(p => p.name === name);
    return viewForPid(ownPlayer ? ownPlayer.pid : null, isOnline);
  }

  return { S, addPlayer, removePlayer, startGame, nextHand, restartAll, applyAction, viewFor, viewForPid, indexOf: n => S.players.findIndex(p => p.name === n) };
}

module.exports = { createGame, best7, handName, START, BB, SB, MAXP };
