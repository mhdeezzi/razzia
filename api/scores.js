// Fichier généré par scripts/build-live-api.mjs à partir de src/foot/scores-api.ts (ne pas modifier à la main).

// src/live/flashscore-odds.ts
var obj = (v) => v != null && typeof v === "object" && !Array.isArray(v) ? v : void 0;
var text = (v) => typeof v === "string" ? v : null;
var array = (v, name) => {
  if (!Array.isArray(v)) throw new Error("Format des cotes modifi\xE9 : " + name);
  return v;
};
var idOf = (v) => {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v <= 0) throw new Error("Identifiant bookmaker absent ou invalide");
  return v;
};
var decimal = (v) => {
  const s = typeof v === "number" ? String(v) : text(v);
  return s && /^\d+(?:\.\d+)?$/.test(s) && Number.isFinite(Number(s)) && Number(s) >= 1 ? Number(s) : null;
};
function oddsData(feed, key) {
  const root = obj(JSON.parse(feed.raw));
  const data = obj(root?.data);
  if (!root || root.errors != null && (!Array.isArray(root.errors) || root.errors.length > 0) || !data || !Object.hasOwn(data, key)) throw new Error("R\xE9ponse de cotes incompl\xE8te : " + key);
  if (data[key] === null) return null;
  const value = obj(data[key]);
  if (!value) throw new Error("Format des cotes modifi\xE9 : " + key);
  return value;
}
function bookmakerNames(settings) {
  const entries = obj(settings)?.bookmakers;
  const names = /* @__PURE__ */ new Map();
  if (entries == null) return names;
  for (const entry of array(entries, "bookmakers")) {
    const book = obj(obj(entry)?.bookmaker);
    if (book && typeof book.name === "string") names.set(idOf(book.id), book.name);
  }
  return names;
}
function quote(match, feed, feedKey, phase, book, names, market, scope, value, context = {}) {
  const participantId = text(value.eventParticipantId);
  const homeId = match.fields.find(([k]) => k === "JA")?.[1], awayId = match.fields.find(([k]) => k === "JB")?.[1];
  let side = participantId && participantId === homeId ? "home" : participantId && participantId === awayId ? "away" : null;
  const explicit = text(context.outcome);
  if (!side && ["home", "away", "draw"].includes(explicit ?? "")) side = explicit;
  if (!side && participantId == null && market === "HOME_DRAW_AWAY") side = "draw";
  const handicap = obj(value.handicap) ?? obj(context.handicap);
  const line = handicap && text(handicap.value);
  const change = obj(value.change);
  const active = typeof value.active === "boolean" ? value.active : null;
  const historical = phase === "prematch" && match.state !== "pre";
  const doubleChance = market === "DOUBLE_CHANCE" ? side === "home" ? "1X" : side === "away" ? "X2" : participantId == null ? "12" : null : null;
  const outcome = text(value.selection) ?? text(value.score) ?? text(value.winner) ?? (typeof value.bothTeamsToScore === "boolean" ? value.bothTeamsToScore ? "yes" : "no" : null) ?? text(context.score) ?? explicit ?? doubleChance ?? side ?? participantId ?? "unknown";
  return {
    kind: "bookmaker",
    label: "Cote",
    phase,
    bookmakerId: book,
    bookmakerName: names.get(book) ?? null,
    market,
    scope,
    outcome,
    side,
    participantId,
    handicap: line != null ? { value: line, type: text(handicap?.type) } : null,
    odds: decimal(value.value),
    openingOdds: decimal(value.opening),
    previousOdds: decimal(change?.previous),
    rawValue: text(value.value),
    active,
    status: feed.stale ? "stale" : historical ? "historical" : active === false ? "suspended" : decimal(value.value) == null ? "unknown" : active === true ? "active" : "unknown",
    fetchedAt: feed.fetchedAt,
    ageSeconds: feed.ageSeconds,
    feedKey
  };
}
function parsePrematchOdds(feed, match) {
  const data = oddsData(feed, "findOddsByEventId");
  if (!data) return [];
  if (data.eventId !== match.id) throw new Error("Les cotes re\xE7ues concernent un autre match");
  const names = bookmakerNames(data.settings);
  const quotes = [];
  for (const entry of array(data.odds, "odds")) {
    const market = obj(entry);
    if (!market || typeof market.bettingType !== "string" || typeof market.bettingScope !== "string") throw new Error("March\xE9 de cotes invalide");
    const book = idOf(market.bookmakerId);
    for (const item of array(market.odds, "market.odds")) {
      const value = obj(item);
      if (!value) throw new Error("S\xE9lection de cote invalide");
      quotes.push(quote(match, feed, "prematch", "prematch", book, names, market.bettingType, market.bettingScope, value));
    }
  }
  return quotes;
}
function parseLiveOdds(feed, match, query, names = /* @__PURE__ */ new Map()) {
  const data = oddsData(feed, "findLiveOddsForBookmaker");
  if (!data) return [];
  if (!Object.hasOwn(data, "eventOddsOverview")) throw new Error("March\xE9 live absent de la r\xE9ponse");
  const root = data.eventOddsOverview;
  if (root === null) return [];
  if (!obj(root) && !Array.isArray(root)) throw new Error("March\xE9 live invalide");
  const book = idOf(query.bookmakerId), market = query.market, scope = query.scope;
  if (obj(root)?.bookmakerId != null && obj(root)?.bookmakerId !== book) throw new Error("Les cotes live re\xE7ues concernent un autre bookmaker");
  const feedKey = "live:" + book + ":" + market + ":" + scope;
  const quotes = [];
  let explicitEmpty = false;
  const outcomes = { home: "home", away: "away", draw: "draw", over: "OVER", under: "UNDER", yes: "yes", no: "no", odd: "ODD", even: "EVEN", homeOrDraw: "1X", awayOrDraw: "X2", noDraw: "12", none: "none" };
  const walk = (node, context = {}) => {
    if (Array.isArray(node)) {
      if (!node.length) explicitEmpty = true;
      for (const item of node) walk(item, context);
      return;
    }
    const value = obj(node);
    if (!value) return;
    const inherited = { ...context, ...obj(value.handicap) ? { handicap: value.handicap } : {}, ...typeof value.score === "string" ? { score: value.score } : {} };
    const priceFields = Object.hasOwn(value, "active") || Object.hasOwn(value, "opening") || Object.hasOwn(value, "eventParticipantId");
    if (value.__typename === "EventOddsOverviewItem" || priceFields && (Object.hasOwn(value, "value") || context.outcome != null)) {
      quotes.push(quote(match, feed, feedKey, "live", book, names, market, scope, value, inherited));
      return;
    }
    for (const [key, child] of Object.entries(value)) {
      if (["handicap", "change", "subscriptionSubjects"].includes(key)) continue;
      if (outcomes[key] && child === null) explicitEmpty = true;
      walk(child, { ...inherited, ...outcomes[key] ? { outcome: outcomes[key] } : {} });
    }
  };
  walk(root);
  if (!quotes.length && !explicitEmpty) throw new Error("Structure du march\xE9 live non reconnue");
  return quotes;
}
async function readOdds(match, request, options = {}) {
  const feeds = {}, errors = {};
  const quotes = [];
  let liveMarkets = 0, liveReads = 0;
  const get = async (key, query) => {
    const feed = await request(query);
    feeds[key] = feed;
    if (feed.stale) errors[key] = feed.staleReason ?? "Derni\xE8res cotes connues, source indisponible";
    return feed;
  };
  const prematch = (async () => {
    try {
      quotes.push(...parsePrematchOdds(await get("prematch", { hash: "oce", eventId: match.id }), match));
    } catch (e) {
      errors.prematch = e instanceof Error ? e.message : "Cotes indisponibles";
    }
  })();
  const live = (async () => {
    if (match.state !== "in") return;
    try {
      const menu = oddsData(await get("liveMenu", { hash: "lobtm", eventId: match.id }), "getLiveOddsBettingTypeMenu");
      if (!menu) return;
      const names = bookmakerNames(menu.settings);
      const jobs = /* @__PURE__ */ new Map();
      for (const entry of array(menu.items, "liveMenu.items")) {
        const item = obj(entry);
        if (!item || typeof item.bettingType !== "string" || typeof item.bettingScope !== "string") throw new Error("Menu de march\xE9s live invalide");
        if (item.isActive === false || !array(item.types, "liveMenu.types").includes("LIVE")) continue;
        if (options.liveMarkets && !options.liveMarkets.includes(item.bettingType)) continue;
        if (options.liveScopes && !options.liveScopes.includes(item.bettingScope)) continue;
        for (const book of array(item.bookmakerIds, "liveMenu.bookmakerIds")) {
          const id = idOf(book), key = "live:" + id + ":" + item.bettingType + ":" + item.bettingScope;
          jobs.set(key, { hash: "ole2", eventId: match.id, bookmakerId: id, market: item.bettingType, scope: item.bettingScope });
        }
      }
      liveMarkets = jobs.size;
      const entries = [...jobs];
      let index = 0;
      await Promise.all(Array.from({ length: Math.min(4, entries.length) }, async () => {
        while (index < entries.length) {
          const [key, query] = entries[index++];
          try {
            quotes.push(...parseLiveOdds(await get(key, query), match, query, names));
            liveReads++;
          } catch (e) {
            errors[key] = e instanceof Error ? e.message : "Cote live indisponible";
          }
        }
      }));
    } catch (e) {
      errors.liveMenu = e instanceof Error ? e.message : "Menu des cotes live indisponible";
    }
  })();
  await Promise.all([prematch, live]);
  quotes.sort((a, b) => (a.phase + a.bookmakerId + a.market + a.scope + a.outcome).localeCompare(b.phase + b.bookmakerId + b.market + b.scope + b.outcome));
  return { source: "flashscore", label: "Cote", complete: !Object.keys(errors).length, quotes, feeds, errors, liveRequested: match.state === "in", liveMarkets, liveReads, retryAfterMs: 0 };
}

// src/live/flashscore.ts
var SPORTS = ["foot", "tennis", "nba"];
function records(raw) {
  return raw.split("~").map((record) => record.split("\xAC").flatMap((field2) => {
    const i = field2.indexOf("\xF7");
    return i < 0 ? [] : [[field2.slice(0, i), field2.slice(i + 1)]];
  })).filter((fields) => fields.length > 0);
}
var field = (fields, key) => fields.find(([k]) => k === key)?.[1];
var number = (value) => value != null && value.trim() !== "" && Number.isFinite(Number(value)) ? Number(value) : null;
function parseBoard(sport, feed) {
  const matches = [];
  let leagueFields = [];
  for (const fields of records(feed.raw)) {
    if (field(fields, "ZA") != null) leagueFields = fields;
    const id = field(fields, "AA");
    if (!id || !/^[a-zA-Z0-9]{8}$/.test(id)) continue;
    const league = field(leagueFields, "ZA") ?? "";
    if (sport === "nba" && !/^USA: NBA(?:\s+-|$)/.test(league)) continue;
    const state = field(fields, "AB");
    const timestamp = number(field(fields, "AD"));
    const date = timestamp == null ? null : new Date(timestamp * 1e3);
    matches.push({
      id,
      sport,
      league,
      leagueFields,
      fields,
      start: date && Number.isFinite(date.getTime()) ? date.toISOString() : null,
      state: state === "1" ? "pre" : state === "2" ? "in" : state === "3" ? "post" : "unknown",
      stage: field(fields, "AC") ?? "",
      home: field(fields, "AE") ?? "",
      away: field(fields, "AF") ?? "",
      score: [number(field(fields, "AG")), number(field(fields, "AH"))]
    });
  }
  return { sport, fetchedAt: feed.fetchedAt, ageSeconds: feed.ageSeconds, matches, stale: !!feed.stale, staleReason: feed.staleReason };
}
function parseStatistics(raw) {
  let period = "", group = "";
  const out = [];
  for (const fields of records(raw)) {
    period = field(fields, "SE") ?? period;
    group = field(fields, "SF") ?? group;
    const label = field(fields, "SG");
    if (label != null) out.push({ period, group, id: field(fields, "SD"), label, home: field(fields, "SH") ?? null, away: field(fields, "SI") ?? null });
  }
  return out;
}
function publicSettings(html) {
  const match = /window\.environment\s*=\s*/.exec(html);
  if (!match) throw new Error("Configuration publique Flashscore introuvable");
  const start = match.index + match[0].length;
  let depth = 0, quoted = false, escaped = false;
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) {
      const settings = JSON.parse(html.slice(start, i + 1));
      const sign = settings.config?.app?.feed_sign;
      if (typeof sign !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(sign)) throw new Error("Format de configuration Flashscore modifi\xE9");
      return { sign };
    }
  }
  throw new Error("Configuration publique Flashscore incompl\xE8te");
}
function refusal(status) {
  const why = status === 429 ? "trop de demandes, Flashscore nous limite" : status === 401 || status === 403 ? "acc\xE8s refus\xE9 par Flashscore" : status === 404 || status === 410 ? "adresse introuvable, Flashscore a peut-\xEAtre chang\xE9" : status >= 500 ? "panne du c\xF4t\xE9 de Flashscore" : "r\xE9ponse anormale de Flashscore";
  return `${why} (HTTP ${status})`;
}
var paused = (by) => `en pause apr\xE8s un refus${by ? ` : ${by}` : ""}`;
function unreachable(error) {
  const e = error;
  if (e?.name === "TimeoutError" || e?.name === "AbortError") return new Error("pas de r\xE9ponse de Flashscore en 8 secondes", { cause: error });
  if (error instanceof TypeError) return new Error(`connexion \xE0 Flashscore impossible${e?.cause?.code ? ` (${e.cause.code})` : ""}`, { cause: error });
  return error instanceof Error ? error : new Error("source indisponible");
}
var SourceError = class extends Error {
  status;
  retryAfterMs;
  refreshable;
  constructor(message, status, retryAfterMs, refreshable = false) {
    super(message);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    this.refreshable = refreshable;
  }
};
var SETTINGS_TTL_MS = 5 * 6e4;
var SETTINGS_RETRY_MS = 3e4;
var STALE_MS = 6e4;
var Flashscore = class {
  fetcher;
  now;
  ttlMs;
  concurrency;
  oddsLocale;
  active = 0;
  waiting = [];
  cache = /* @__PURE__ */ new Map();
  pending = /* @__PURE__ */ new Map();
  oddsCache = /* @__PURE__ */ new Map();
  oddsPending = /* @__PURE__ */ new Map();
  settings;
  settingPending;
  settingsRetryAt = 0;
  settingsError;
  renewal;
  blockedUntil = 0;
  oddsBlockedUntil = 0;
  // Refus à l'origine de la pause : sans lui, l'alerte ne dirait que « en pause ».
  blockedBy = "";
  oddsBlockedBy = "";
  constructor(options = {}) {
    this.fetcher = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
    this.ttlMs = options.ttlMs ?? 1e3;
    this.concurrency = options.concurrency ?? 4;
    this.oddsLocale = options.oddsLocale ?? "global";
    if (!["global", "fr"].includes(this.oddsLocale)) throw new Error("March\xE9 Flashscore invalide");
    if (!Number.isInteger(this.concurrency) || this.concurrency < 1) throw new Error("Concurrence invalide");
  }
  retryAfterMs() {
    return Math.max(0, this.blockedUntil - this.now(), this.settings ? 0 : this.settingsRetryAt - this.now());
  }
  oddsRetryAfterMs() {
    return Math.max(0, this.oddsBlockedUntil - this.now());
  }
  pause(error) {
    this.blockedBy = error.message;
    this.blockedUntil = Math.max(this.blockedUntil, this.now() + error.retryAfterMs);
  }
  async request(url, headers2 = {}, mayRefresh = false, settingsRequest = false, oddsRequest = false) {
    if (this.active >= this.concurrency) await new Promise((resolve2) => settingsRequest ? this.waiting.unshift(resolve2) : this.waiting.push(resolve2));
    else this.active++;
    try {
      const blockedUntil = oddsRequest ? this.oddsBlockedUntil : this.blockedUntil;
      if (this.now() < blockedUntil) throw new SourceError(paused(oddsRequest ? this.oddsBlockedBy : this.blockedBy), 429, blockedUntil - this.now());
      const response = await this.fetcher(url, { headers: typeof headers2 === "function" ? headers2() : headers2, signal: AbortSignal.timeout(8e3) }).catch((error) => {
        throw unreachable(error);
      });
      if (oddsRequest && response.status === 202) {
        const ms = Number(response.headers.get("x-retry-after-ms"));
        const retry = response.headers.get("retry-after");
        const retryMs = retry && /^\d+$/.test(retry) ? Number(retry) * 1e3 : retry ? Date.parse(retry) - this.now() : 0;
        const wait = Math.max(Number.isFinite(ms) && ms > 0 ? ms : 5e3, Number.isFinite(retryMs) ? retryMs : 0);
        this.oddsBlockedUntil = Math.max(this.oddsBlockedUntil, this.now() + wait);
        this.oddsBlockedBy = "cotes en pr\xE9paration chez Flashscore (HTTP 202)";
        await response.body?.cancel().catch(() => void 0);
        throw new SourceError(this.oddsBlockedBy, 202, wait);
      }
      if (!response.ok) {
        const retry = response.headers.get("retry-after");
        const delay = retry && /^\d+$/.test(retry) ? Number(retry) * 1e3 : retry ? Date.parse(retry) - this.now() : 6e4;
        const retryAfterMs = Number.isFinite(delay) ? Math.max(5e3, delay) : 6e4;
        const refreshable = mayRefresh && [401, 403].includes(response.status) && retry == null;
        const error = new SourceError(refusal(response.status), response.status, retryAfterMs, refreshable);
        if (!settingsRequest && !refreshable && ([401, 403, 429].includes(response.status) || retry != null)) {
          if (oddsRequest) {
            this.oddsBlockedBy = error.message;
            this.oddsBlockedUntil = Math.max(this.oddsBlockedUntil, this.now() + retryAfterMs);
          } else this.pause(error);
        }
        await response.body?.cancel().catch(() => void 0);
        throw error;
      }
      const raw = await response.text().catch((error) => {
        throw unreachable(error);
      });
      const age = response.headers.get("age");
      return { raw, fetchedAt: new Date(this.now()).toISOString(), sourceDate: response.headers.get("date"), ageSeconds: age == null ? null : number(age), stale: false };
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    }
  }
  async refreshSettings() {
    if (this.settingPending) return this.settingPending;
    if (this.now() < this.settingsRetryAt) throw this.settingsError;
    this.settingPending = (async () => {
      const page = await this.request("https://www.flashscore.com/basketball/usa/nba/", { "Cache-Control": "no-cache", Pragma: "no-cache" }, false, true);
      this.settings = { ...publicSettings(page.raw), at: this.now() };
      this.settingsRetryAt = 0;
      this.settingsError = void 0;
      return this.settings;
    })();
    try {
      return await this.settingPending;
    } catch (error) {
      this.settingsError = error;
      this.settingsRetryAt = this.now() + Math.max(SETTINGS_RETRY_MS, this.retryAfterMs(), error instanceof SourceError ? error.retryAfterMs : 0);
      throw error;
    } finally {
      this.settingPending = void 0;
    }
  }
  async sign() {
    const current = this.settings;
    if (!current) return this.refreshSettings();
    if (this.now() - current.at >= SETTINGS_TTL_MS && this.now() >= this.settingsRetryAt && !this.settingPending) {
      void this.refreshSettings().catch(() => void 0);
    }
    return current;
  }
  async renew(rejected, error) {
    if (this.retryAfterMs()) throw new SourceError(paused(this.blockedBy), 429, this.retryAfterMs());
    if (this.settings && this.settings.sign !== rejected) return this.settings;
    if (this.renewal?.rejected === rejected) return this.renewal.promise;
    const promise = (async () => {
      try {
        const next = await this.refreshSettings();
        if (next.sign === rejected) throw error;
        return next;
      } catch (refreshError) {
        this.pause(error);
        throw refreshError;
      }
    })();
    this.renewal = { rejected, promise };
    try {
      return await promise;
    } finally {
      if (this.renewal?.promise === promise) this.renewal = void 0;
    }
  }
  async readFeed(name) {
    let signature = await this.sign();
    const read = async (mayRefresh) => {
      const feed = await this.request("https://global.flashscore.ninja/2/x/feed/" + name, () => {
        signature = this.settings ?? signature;
        return { "x-fsign": signature.sign, Referer: "https://www.flashscore.com/" };
      }, mayRefresh);
      if (feed.raw.trim() && !/^~*[A-Z][A-Z0-9]*÷/.test(feed.raw.trim())) {
        const error = new SourceError("R\xE9ponse Flashscore inattendue (flux remplac\xE9 par une page ou une erreur)", 502, 6e4, mayRefresh);
        if (!mayRefresh) this.pause(error);
        throw error;
      }
      return feed;
    };
    try {
      return await read(true);
    } catch (error) {
      if (!(error instanceof SourceError) || !error.refreshable) throw error;
      signature = await this.renew(signature.sign, error);
      return read(false);
    }
  }
  async feed(name) {
    if (!/^[a-zA-Z0-9_-]+$/.test(name)) throw new Error("Nom de flux invalide");
    const cached = this.cache.get(name);
    if (cached && this.now() - cached.at < this.ttlMs) return cached.feed;
    const existing = this.pending.get(name);
    if (existing) return existing;
    const pending = (async () => {
      try {
        const feed = await this.readFeed(name);
        this.cache.set(name, { at: this.now(), feed });
        if (this.cache.size > 1e3) this.cache.delete(this.cache.keys().next().value);
        return feed;
      } catch (error) {
        if (cached && this.now() - cached.at <= STALE_MS) return {
          ...cached.feed,
          stale: true,
          staleReason: error instanceof Error ? error.message : "Source indisponible"
        };
        throw error;
      }
    })();
    this.pending.set(name, pending);
    try {
      return await pending;
    } finally {
      this.pending.delete(name);
    }
  }
  async board(sport, day = 0) {
    if (!SPORTS.includes(sport)) throw new Error("Sport invalide");
    if (!Number.isInteger(day) || day < -1 || day > 7) throw new Error("Jour Flashscore : un entier de -1 (hier) \xE0 7");
    const id = { foot: 1, tennis: 2, nba: 3 }[sport];
    return parseBoard(sport, await this.feed("f_" + id + "_" + day + "_3_en_1"));
  }
  async oddsFeed(query) {
    if (!/^[a-zA-Z0-9]{8}$/.test(query.eventId) || !["oce", "lobtm", "ole2"].includes(query.hash)) throw new Error("Requ\xEAte de cotes invalide");
    const params = new URLSearchParams({ _hash: query.hash, eventId: query.eventId });
    const project = this.oddsLocale === "fr" ? "16" : "2";
    if (query.hash === "ole2") {
      if (!Number.isSafeInteger(query.bookmakerId) || query.bookmakerId <= 0 || !/^[A-Z0-9_]{1,80}$/.test(query.market ?? "") || !/^[A-Z0-9_]{1,80}$/.test(query.scope ?? "")) throw new Error("March\xE9 live invalide");
      params.set("bookmakerId", String(query.bookmakerId));
      params.set("betType", query.market);
      params.set("betScope", query.scope);
    } else {
      params.set("projectId", project);
      params.set("geoIpCode", this.oddsLocale === "fr" ? "FR" : "");
      params.set("geoIpSubdivisionCode", "");
    }
    const key = "odds:" + params;
    const cached = this.oddsCache.get(key);
    if (cached && this.now() - cached.at < this.ttlMs) return cached.feed;
    const existing = this.oddsPending.get(key);
    if (existing) return existing;
    const pending = (async () => {
      try {
        const origin = query.hash === "oce" ? "https://global.ds.lsapp.eu/odds/pq_graphql" : `https://${project}.ds.lsapp.eu/pq_graphql`;
        const feed = await this.request(origin + "?" + params, { Accept: "application/json" }, false, false, true);
        oddsData(feed, query.hash === "oce" ? "findOddsByEventId" : query.hash === "lobtm" ? "getLiveOddsBettingTypeMenu" : "findLiveOddsForBookmaker");
        this.oddsCache.set(key, { at: this.now(), feed });
        if (this.oddsCache.size > 1e3) this.oddsCache.delete(this.oddsCache.keys().next().value);
        return feed;
      } catch (error) {
        if (cached && this.now() - cached.at <= STALE_MS) return { ...cached.feed, stale: true, staleReason: error instanceof Error ? error.message : "Cotes indisponibles" };
        throw error;
      }
    })();
    this.oddsPending.set(key, pending);
    try {
      return await pending;
    } finally {
      this.oddsPending.delete(key);
    }
  }
  async odds(match, options = {}) {
    const result = await readOdds(match, (query) => this.oddsFeed(query), options);
    return { ...result, projectId: this.oddsLocale === "fr" ? 16 : 2, countryCode: this.oddsLocale === "fr" ? "FR" : "", retryAfterMs: this.oddsRetryAfterMs() };
  }
  async detail(match, board, options = {}) {
    if (!/^[a-zA-Z0-9]{8}$/.test(match.id)) throw new Error("Identifiant Flashscore invalide");
    const id = match.id;
    const names = {
      summary: "df_sur_1_" + id,
      common: "dc_1_" + id,
      statistics: "df_st_1_" + id,
      players: "df_psn_1_" + id,
      timeline: "df_sui_1_" + id
    };
    if (match.sport === "tennis") {
      names.history = "df_mh_1_" + id;
      names.currentGame = "df_mhs_1_" + id;
    }
    const feeds = {}, errors = {};
    if (board.stale) errors.board = board.staleReason ?? "Dernier tableau connu, source indisponible";
    await Promise.all(Object.entries(names).map(async ([kind, name]) => {
      try {
        feeds[kind] = await this.feed(name);
        if (feeds[kind].stale) errors[kind] = feeds[kind].staleReason ?? "Derni\xE8re lecture connue, source indisponible";
      } catch (e) {
        errors[kind] = e instanceof Error ? e.message : "Flux indisponible";
      }
    }));
    const odds = options.odds ? await this.odds(match) : void 0;
    if (odds && !odds.complete) errors.odds = Object.values(odds.errors).join("; ");
    return {
      source: "flashscore",
      match,
      boardFetchedAt: board.fetchedAt,
      boardAgeSeconds: board.ageSeconds,
      boardStale: board.stale,
      collectedAt: new Date(this.now()).toISOString(),
      complete: !Object.keys(errors).length,
      statistics: parseStatistics(feeds.statistics?.raw ?? ""),
      feeds,
      errors,
      ...odds ? { odds } : {}
    };
  }
};

// src/live/sources/matching.ts
var translit = (s) => s.replace(/[øØ]/g, "o").replace(/[æÆ]/g, "ae").replace(/ß/g, "ss").replace(/[łŁ]/g, "l").replace(/[đĐ]/g, "d").replace(/ı/g, "i");
var words = (s) => translit(s).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(/\s+/).filter(Boolean);
var norm = (s) => words(s).join(" ");
var NBA = {
  ATL: ["Atlanta Hawks"],
  BOS: ["Boston Celtics"],
  BKN: ["Brooklyn Nets", "BRK"],
  CHA: ["Charlotte Hornets"],
  CHI: ["Chicago Bulls"],
  CLE: ["Cleveland Cavaliers"],
  DAL: ["Dallas Mavericks"],
  DEN: ["Denver Nuggets"],
  DET: ["Detroit Pistons"],
  GSW: ["Golden State Warriors", "GS"],
  HOU: ["Houston Rockets"],
  IND: ["Indiana Pacers"],
  LAC: ["Los Angeles Clippers", "LA Clippers"],
  LAL: ["Los Angeles Lakers", "LA Lakers"],
  MEM: ["Memphis Grizzlies"],
  MIA: ["Miami Heat"],
  MIL: ["Milwaukee Bucks"],
  MIN: ["Minnesota Timberwolves"],
  NOP: ["New Orleans Pelicans", "NO"],
  NYK: ["New York Knicks", "NY"],
  OKC: ["Oklahoma City Thunder"],
  ORL: ["Orlando Magic"],
  PHI: ["Philadelphia 76ers"],
  PHX: ["Phoenix Suns", "PHO"],
  POR: ["Portland Trail Blazers"],
  SAC: ["Sacramento Kings"],
  SAS: ["San Antonio Spurs", "SA"],
  TOR: ["Toronto Raptors"],
  UTA: ["Utah Jazz", "UTAH"],
  WAS: ["Washington Wizards", "WSH"]
};
var nbaNames = new Map(Object.entries(NBA).flatMap(([tri, names]) => [tri, ...names].map((name) => [norm(name), tri])));
var footballAliases = {
  psg: "paris saint germain",
  "paris sg": "paris saint germain",
  "man utd": "manchester united",
  "manchester utd": "manchester united",
  "man city": "manchester city",
  // « Internazionale » et non « Inter Milan » : « Milan » seul ne doit pas s'y retrouver.
  inter: "internazionale",
  "inter milan": "internazionale",
  "internazionale milano": "internazionale",
  "athletic club": "athletic bilbao",
  "bayern munchen": "bayern munich",
  "royale union sg": "union saint gilloise"
};
var KEEP = /* @__PURE__ */ new Set(["paris fc", "dundee fc"]);
var club = (s) => {
  if (KEEP.has(norm(s))) return norm(s);
  const name = words(s).filter((w) => !["fc", "cf", "afc", "sc", "fk", "kv"].includes(w)).map((w) => ["w", "women", "feminin", "feminines"].includes(w) ? "women" : w === "st" ? "saint" : w).join(" ");
  return footballAliases[name] ?? name;
};
var marker = (w, i, all) => /^(women|u\d{2}|ii|iii|reserves|youth)$/.test(w) || w === "b" && i > 0 && i === all.length - 1;
var GENERIC = /* @__PURE__ */ new Set(["real", "united", "city", "athletic", "atletico", "sporting", "inter", "club", "union", "dinamo", "dynamo", "olympique", "racing", "borussia", "deportivo", "sport", "saint", "town", "county", "rovers", "albion", "hotspur", "royal", "royale", "the", "del", "de", "la", "le"]);
function covers(short, long) {
  let j = 0, real = false;
  for (const t of short) {
    while (j < long.length && long[j] !== t && !(t.length <= 3 && long[j].length > t.length && long[j].startsWith(t))) j++;
    if (j === long.length) return false;
    if (long[j] === t && t.length >= 3 && !GENERIC.has(t)) real = true;
    j++;
  }
  return real;
}
function sameClub(a, b) {
  const x = club(a), y = club(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const X = x.split(" "), Y = y.split(" ");
  const marks = (t) => t.filter(marker).sort().join(" ");
  if (marks(X) !== marks(Y)) return false;
  const xs = X.filter((w, i, all) => !marker(w, i, all)), ys = Y.filter((w, i, all) => !marker(w, i, all));
  return covers(xs, ys) || covers(ys, xs);
}
function player(s) {
  const abbr = s.trim().match(/^(.+?)\s+([\p{L}'-]{2,}\.)$/u);
  if (abbr) {
    const surname = words(abbr[1]).join(" "), prefix = words(abbr[2]).join("");
    if (surname && prefix) return { surnames: [surname], initial: prefix[0], prefix };
  }
  const tokens = words(s);
  if (!tokens.length) return { surnames: [] };
  const tail = tokens.findIndex((w) => w.length === 1);
  if (tail > 0 && tokens.slice(tail).every((w) => w.length === 1)) return { surnames: [tokens.slice(0, tail).join(" ")], initial: tokens[tail] };
  let first = 0;
  while (tokens[first]?.length === 1) first++;
  if (first) return { surnames: [tokens.slice(first).join(" ")].filter(Boolean), initial: tokens[0] };
  if (tokens.length === 1) return { surnames: tokens };
  return { surnames: tokens.slice(1).map((_, i) => tokens.slice(i + 1).join(" ")), initial: tokens[0][0], firstName: tokens[0] };
}
function sameParticipant(a, b, sport) {
  if (!norm(a) || !norm(b)) return false;
  if (norm(a) === norm(b)) return true;
  if (sport === "nba") {
    const x2 = nbaNames.get(norm(a)), y2 = nbaNames.get(norm(b));
    return x2 != null && x2 === y2;
  }
  if (sport === "foot") return sameClub(a, b);
  if (a.includes("/") || b.includes("/")) return false;
  const x = player(a), y = player(b);
  if (x.firstName && y.firstName && x.firstName !== y.firstName) return false;
  const short = x.prefix ? x : y.prefix ? y : void 0, full = short === x ? y : x;
  if (short?.prefix && (full.prefix ? full.prefix !== short.prefix : full.firstName && !full.firstName.startsWith(short.prefix))) return false;
  return !!x.initial && x.initial === y.initial && x.surnames.some((name) => y.surnames.includes(name));
}

// src/foot/scores.ts
var ESPN_LEAGUE = { 47: "eng.1", 87: "esp.1", 53: "fra.1", 42: "uefa.champions", 73: "uefa.europa", 55: "ita.1", 54: "ger.1", 138: "esp.copa_del_rey", 133: "eng.league_cup", 134: "fra.coupe_de_france", 40: "bel.1" };
function fsMinute(m, now = Date.now()) {
  if (m.stage === "38") return "MT";
  const ao = Number(m.fields.find(([k]) => k === "AO")?.[1]);
  if (!Number.isFinite(ao) || m.stage !== "12" && m.stage !== "13") return void 0;
  const n = Math.max(1, Math.floor((now / 1e3 - ao) / 60) + 1);
  if (m.stage === "12") return n > 45 ? "45+'" : `${n}'`;
  return n + 45 > 90 ? "90+'" : `${n + 45}'`;
}
function fsRows(matches, now = Date.now()) {
  return matches.filter((m) => m.start && m.state !== "unknown").map((m) => ({
    home: m.home,
    away: m.away,
    start: m.start,
    state: m.state,
    score: m.score[0] != null && m.score[1] != null ? [m.score[0], m.score[1]] : null,
    minute: m.state === "in" ? fsMinute(m, now) : void 0
  }));
}
function espnRows(data) {
  const out = [];
  for (const e of data?.events ?? []) {
    const c = e.competitions?.[0], st = e.status?.type ?? c?.status?.type;
    const h = c?.competitors?.find((x) => x.homeAway === "home"), a = c?.competitors?.find((x) => x.homeAway === "away");
    if (!h || !a || !e.date) continue;
    const state = st?.completed || st?.state === "post" ? "post" : st?.state === "in" ? "in" : "pre";
    if (/POSTPONED|CANCELED|CANCELLED|ABANDONED|SUSPENDED/.test(st?.name ?? "")) continue;
    const sh = Number(h.score), sa = Number(a.score);
    out.push({
      home: h.team?.displayName ?? "",
      away: a.team?.displayName ?? "",
      start: new Date(e.date).toISOString(),
      state,
      score: state !== "pre" && Number.isFinite(sh) && Number.isFinite(sa) ? [sh, sa] : null,
      minute: state === "in" ? st?.name === "STATUS_HALFTIME" ? "MT" : e.status?.displayClock?.replace(/'\+(\d+)'$/, "+$1'") : void 0,
      // ESPN : STATUS_FINAL_AET (après prolongation), STATUS_FINAL_PEN (tirs au but, prolongation possible avant).
      ...state === "post" && /AET|PEN|EXTRA|SHOOTOUT|OVERTIME/.test(st?.name ?? "") ? { et: true } : {}
    });
  }
  return out;
}
var ALIAS = {
  "stade rennais": "rennes",
  "fc cologne": "koln",
  "1 fc koln": "koln",
  "cologne": "koln",
  "hamburg sv": "hamburger sv",
  "hamburg": "hamburger sv",
  "deportivo": "deportivo a coruna",
  "hapoel be er": "hapoel beer sheva",
  "bayern munich": "bayern munchen",
  "inter milan": "inter"
};
var plain = (s) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
var club2 = (a, b) => sameParticipant(a, b, "foot") || (ALIAS[plain(a)] ?? plain(a)) === (ALIAS[plain(b)] ?? plain(b));
var near = (r, t, ms) => Math.abs(Date.parse(r.start) - Date.parse(t.start)) < ms;
var find = (t, rows) => {
  const both = rows.filter((r) => near(r, t, 3 * 36e5) && club2(t.home, r.home) && club2(t.away, r.away));
  if (both.length) return both.length === 1 ? both[0] : void 0;
  const one = rows.filter((r) => near(r, t, 30 * 6e4) && (club2(t.home, r.home) || club2(t.away, r.away)));
  return one.length === 1 ? one[0] : void 0;
};
var same = (a, b) => a[0] === b[0] && a[1] === b[1];
function resolve(t, fs, espn) {
  const f = find(t, fs), e = find(t, espn);
  const F = f?.score && f.state !== "pre" ? f : void 0, E = e?.score && e.state !== "pre" ? e : void 0;
  if (!F && !E) return void 0;
  const et = E?.et ? { et: true } : {};
  if (F?.state === "post" && E?.state === "post") return same(F.score, E.score) ? { state: "post", score: F.score, src: "flashscore+espn", confirmed: true, ...et } : { state: "post", score: E.score, src: "espn", ...et };
  if (E?.state === "post") return { state: "post", score: E.score, src: "espn", confirmed: !!F && same(F.score, E.score), ...et };
  if (F?.state === "post") return { state: "post", score: F.score, src: "flashscore", confirmed: !!E && same(F.score, E.score) };
  if (F) return { state: "in", score: F.score, minute: F.minute ?? E?.minute, src: "flashscore", confirmed: !!E && same(F.score, E.score) };
  return { state: "in", score: E.score, minute: E.minute, src: "espn" };
}
var espnDay = (iso) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso)).replaceAll("-", "");
var ScoreSources = class {
  fs;
  fetcher;
  cache = /* @__PURE__ */ new Map();
  constructor(fetcher = fetch, fs) {
    this.fetcher = fetcher;
    this.fs = fs ?? new Flashscore({ ttlMs: 1e4 });
  }
  memo(key, ttl, load) {
    const c = this.cache.get(key);
    if (c && Date.now() - c.at < ttl) return c.rows;
    const rows = load().catch((e) => {
      this.cache.delete(key);
      throw e;
    });
    this.cache.set(key, { at: Date.now(), rows });
    if (this.cache.size > 200) this.cache.delete(this.cache.keys().next().value);
    return rows;
  }
  flashscore(day) {
    return this.memo(`fs:${day}`, day < 0 ? 12e4 : 1e4, async () => fsRows((await this.fs.board("foot", day)).matches));
  }
  espn(league, day) {
    const old = day < espnDay(new Date(Date.now() - 864e5).toISOString());
    return this.memo(`espn:${league}:${day}`, old ? 6e5 : 15e3, async () => {
      const r = await this.fetcher(`https://site.api.espn.com/apis/site/v2/sports/soccer/${league}/scoreboard?dates=${day}`, { signal: AbortSignal.timeout(8e3) });
      if (!r.ok) throw new Error(`ESPN ${r.status}`);
      return espnRows(await r.json());
    });
  }
  /** Scores des matchs demandés ; une source en panne n'empêche pas l'autre de répondre. */
  async scores(targets, now = Date.now()) {
    const errors = [];
    const started = targets.filter((t) => Date.parse(t.start) < now + 10 * 6e4);
    const fsDays = [...new Set(started.flatMap((t) => {
      const d = Math.floor(Date.parse(t.start) / 864e5) - Math.floor(now / 864e5);
      return [d - 1, d, d + 1].filter((x) => x >= -1 && x <= 0);
    }))];
    const espnKeys = [...new Set(started.filter((t) => ESPN_LEAGUE[t.lg]).map((t) => `${ESPN_LEAGUE[t.lg]}|${espnDay(t.start)}`))];
    const [fsAll, espnAll] = await Promise.all([
      Promise.all(fsDays.map((d) => this.flashscore(d).catch((e) => {
        errors.push(`flashscore ${d} : ${e.message}`);
        return [];
      }))),
      Promise.all(espnKeys.map((k) => {
        const [lg, d] = k.split("|");
        return this.espn(lg, d).catch((e) => {
          errors.push(`espn ${k} : ${e.message}`);
          return [];
        });
      }))
    ]);
    const fs = fsAll.flat(), espn = espnAll.flat();
    const scores = {};
    for (const t of started) {
      const l = resolve(t, fs, espn);
      if (l) scores[t.id] = l;
    }
    return { scores, errors };
  }
};

// src/foot/scores-api.ts
var sources = new ScoreSources();
var headers = { "Cache-Control": "no-store" };
var valid = (m) => m && /^\d{4,12}$/.test(String(m.id)) && Number.isInteger(m.lg) && typeof m.home === "string" && typeof m.away === "string" && m.home.length < 80 && m.away.length < 80 && Number.isFinite(Date.parse(m.start));
async function POST(request) {
  const text2 = await request.text();
  if (text2.length > 3e4) return Response.json({ error: "Demande trop volumineuse" }, { status: 413, headers });
  let body;
  try {
    body = JSON.parse(text2);
  } catch {
    return Response.json({ error: "JSON invalide" }, { status: 400, headers });
  }
  const matches = body?.matches;
  if (!Array.isArray(matches) || matches.length > 80 || !matches.every(valid)) return Response.json({ error: "Jusqu\u2019\xE0 80 matchs {id, lg, home, away, start}" }, { status: 400, headers });
  const { scores, errors } = await sources.scores(matches.map((m) => ({ id: String(m.id), lg: m.lg, home: m.home, away: m.away, start: m.start })));
  return Response.json({ at: (/* @__PURE__ */ new Date()).toISOString(), scores, errors }, { headers });
}
export {
  POST
};
