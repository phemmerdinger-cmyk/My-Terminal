"use strict";

function createActivityLog(limit = 16) {
  const bots = new Map();
  let seq = 0;
  const read = (bot) => bots.get(bot) || { current: null, events: [] };
  function update(bot, phase, title, why, { sym, event = false, at = Date.now() } = {}) {
    const existing = read(bot);
    const current = { phase, title, why, at, ...(sym ? { sym } : {}) };
    const last = existing.events[0];
    const repeat = last && at - last.t < 10 * 60_000 && last.phase === phase && last.title === title && last.why === why && last.sym === sym;
    const events = event && !repeat ? [{ ...current, t: at, id: `${at}:${++seq}` }, ...existing.events].slice(0, limit) : existing.events;
    bots.set(bot, { current, events });
  }
  return { update, read };
}

function currentActivity(bot, { at, busy, logged, duty, session, entryStart, entryEnd, quantPlanAt, quantOpenEnd,
  quantExecuteDay, quantPlannedToday, pendingCount, openCount, dayHalted, marketBlocked }) {
  const show = (phase, title, why) => ({ phase, title, why, at });
  const clock = (m) => `${((Math.floor(m / 60) + 11) % 12) + 1}:${String(m % 60).padStart(2, "0")}`; // minutes after midnight → "9:35"
  const windowText = Number.isFinite(entryStart) && Number.isFinite(entryEnd) ? `${clock(entryStart)}–${clock(entryEnd - 1)} AM ET` : "entry";
  if (busy) return logged || show("working", "Loading paper account", "The strategy check started and is reading the bot's saved positions and orders.");
  if (!session.trading) return show("waiting", "Market closed", session.why ? `Paused: ${session.why}. Trading runs 9 PM to 8 PM ET, from Sunday night to Friday.` : "The U.S. stock market is closed today. Paper trading resumes on the next eligible session.");
  if (!duty) return show("waiting", "Outside bot work hours", "The bots' regular schedule runs weekdays from 6 AM to 5 PM ET. Pending orders still follow their strategy's execution window.");
  const recent = logged && at - logged.at < 3 * 60_000 && ["blocked", "error", "idle"].includes(logged.phase) ? logged : null;
  if (bot === "quant") {
    if (recent?.phase === "error") return recent;
    if (pendingCount && session.ext) return show("queued", "Rebalance queued", session.open ? `Orders fill at the next real ${session.name} price within 1% of the plan; the 9:30 open is the fallback.` : `Waiting: ${session.why}.`);
    if (pendingCount) return show("queued", "Rebalance queued", quantExecuteDay === session.day && session.min >= session.openMinute && session.min < quantOpenEnd
      ? "The rebalance is waiting for the required opening prices or the next approved execution bar."
      : `The momentum rebalance is scheduled for the ${quantExecuteDay} market open.`);
    if (quantPlannedToday) return recent || show("idle", "Today's rebalance review is complete", "The next plan uses final prices after the next trading session.");
    const time = session.close === 780 ? "1:25 PM" : "4:25 PM";
    return show("waiting", "Waiting for finalized daily prices", session.min < quantPlanAt
      ? `The momentum review begins at ${time} ET and plans for the next market open.`
      : "The momentum review runs on the regular schedule after final daily prices become available.");
  }
  if (!session.open && session.why) return show("waiting", "Trading paused", `Paused: ${session.why}.`);
  if (!session.open) return show("waiting", "Market closed", session.min < session.openMinute
    ? "The U.S. regular session opens at 9:30 AM ET. The bot checks execution when its entry window starts."
    : "The U.S. regular session has ended. Entries wait for the next eligible session.");
  if (marketBlocked) return show("blocked", "Market data has stopped updating", marketBlocked);
  if (bot === "day" && dayHalted) return show("blocked", "Daily loss limit reached", "The entry limit has paused new trades for this session. Any existing positions still follow their exit rules.");
  if (recent && recent.phase !== "idle") return recent;
  if (pendingCount) return show("queued", "Paper orders waiting", bot === "day"
    ? "Approved entries wait for their scheduled fresh minute bar."
    : "Queued orders wait for fresh quotes observed after the strategy decision.");
  if (session.ext && !recent) return show("idle", openCount ? "Monitoring open positions" : "Waiting for a setup", bot === "day"
    ? `Trading the ${session.name} session: it reads that session's first minutes, takes at most one trade per ETF and is flat before the session ends.`
    : `Trading the ${session.name} session: stops are checked every minute, and signals from the last finished close can fill within 1% of it.`);
  if (bot === "day" && !session.ext && session.min < entryStart) return show("waiting", "Watching the open", `The strategy needs all the 9:30–${clock(entryStart - 1)} AM ET bars before it can look for a setup.`);
  if (bot === "day" && !session.ext && session.min >= entryEnd) return show("idle", openCount ? "Monitoring open positions" : "Entry window ended",
    `The ${windowText} entry window has ended. Any open positions still follow their stop, target, and close rules.`);
  if (recent) return recent;
  return show("idle", "Waiting for the next check", bot === "day"
    ? "The bot checks completed minute bars for a valid setup."
    : "The bot monitors stops and uses finalized daily prices to make entry and exit decisions at the opening review.");
}

function recentFills(bot, trades, closedQuantPnl, limit = 30) {
  return (trades || []).slice(0, limit).map((trade) => {
    const { t: recordedAt, side, sym, shares, price, why, setup } = trade;
    const hasMarketTime = bot === "swing" && Number.isFinite(trade.marketTime) && trade.marketTime > 0 && trade.marketTime <= recordedAt;
    const t = hasMarketTime ? trade.marketTime : recordedAt;
    const id = trade.id || JSON.stringify([bot, recordedAt, side, sym, shares, price, trade.decisionAt, why]);
    const pnl = bot === "quant" && side === "SELL" ? closedQuantPnl(trade) : trade.pnl;
    return { id, t, side, sym, shares, price, pnl: Number.isFinite(pnl) ? pnl : null, why: why || setup || null,
      ...(hasMarketTime && t !== recordedAt ? { recordedAt } : {}) };
  }).sort((a, b) => b.t - a.t);
}

module.exports = { createActivityLog, currentActivity, recentFills };
