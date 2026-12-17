'use strict';
// Account facts read from each account's .claude.json, plus the usage figures.
// Claude Code caches the REAL server-side utilization in .claude.json
// (cachedUsageUtilization.utilization.five_hour / seven_day = { utilization 0-100, resets_at }).
// We read that number directly. If the cached window already reset (resets_at in
// the past) the figure is stale, so it is reported as unknown ("—") instead of a wrong percentage.
const fs = require('fs');
const { jsonPath } = require('./registry');

// Cache the parsed .claude.json per account: redraws would re-read it for every profile.
const cache = new Map();
function claudeJson(pr, home) {
  const jp = jsonPath(pr, home), now = Date.now(), hit = cache.get(jp);
  if (hit && now - hit.t < 4000) return hit.v;
  let v = {}; try { v = JSON.parse(fs.readFileSync(jp, 'utf8')); } catch (_) {}
  cache.set(jp, { t: now, v });
  return v;
}
const clearCache = () => cache.clear();

function windowUsage(w) {
  if (!w || w.utilization == null) return { pct: null, valid: false, resetsAt: null };
  const resetsAt = w.resets_at ? Date.parse(w.resets_at) : null;
  const expired = !!(resetsAt && resetsAt <= Date.now());
  return { pct: expired ? null : Math.round(w.utilization), valid: !expired, resetsAt, expired };
}
function usageOf(pr, home, cfg) {
  const cu = claudeJson(pr, home).cachedUsageUtilization || {};
  const u = cu.utilization || {};
  const five = windowUsage(u.five_hour), seven = windowUsage(u.seven_day);
  const shown = cfg && cfg.window === '7d' ? seven : five;
  return { ...shown, five, seven, fetchedAt: cu.fetchedAtMs || null, hasData: !!(u.five_hour || u.seven_day) };
}
function infoOf(pr, ctx) {
  const a = claudeJson(pr, ctx.home).oauthAccount || {};
  return {
    key: pr.key, label: pr.label || pr.key, dir: pr.dir,
    loggedIn: !!a.emailAddress, email: a.emailAddress || '',
    plan: a.seatTier || a.userRateLimitTier || '',
    usage: usageOf(pr, ctx.home, ctx.cfg)
  };
}

// green under 50%, amber under 85%, red above; null = unknown
const levelOf = pct => pct == null ? 'unknown' : pct < 50 ? 'green' : pct < 85 ? 'amber' : 'red';

function resetsIn(ms) {
  if (!ms) return '';
  const d = ms - Date.now();
  if (d <= 0) return 'now';
  const m = Math.round(d / 60000); if (m < 60) return `in ${m}m`;
  const h = Math.round(d / 3600000); if (h < 48) return `in ${h}h`;
  return `in ${Math.round(h / 24)}d`;
}
function agoText(ms) {
  if (!ms) return 'a while ago';
  const d = Date.now() - ms;
  if (d < 60000) return 'just now';
  const m = Math.round(d / 60000); if (m < 60) return `${m}m ago`;
  const h = Math.round(d / 3600000); if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}
const windowLabel = cfg => cfg && cfg.window === '7d' ? '7-day' : '5-hour';

module.exports = { claudeJson, clearCache, infoOf, usageOf, levelOf, resetsIn, agoText, windowLabel };
