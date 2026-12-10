/* SmartWalletPro Cloud Auto-Sync, Non-Destructive Merge Engine, and Offline Local Device Vault. */
(function (root, factory) {
    const syncModule = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = syncModule;
    else root.WalletSync = syncModule;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
    'use strict';

    const DRIVE_BACKUP_FILENAME = 'smart_wallet_pro_backup.json';
    const DEFAULT_GOOGLE_CLIENT_ID = '979964659677-jfu9lvaq01vo15r5lfmd8aqltcq9uup0.apps.googleusercontent.com';
    const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
    const PROFILE_SCOPES = 'openid email profile';
    const VAULT_DB_NAME = 'SmartWalletProLocalVault';
    const VAULT_STORE_NAME = 'vault';
    const VAULT_DB_VERSION = 1;
    const AUTO_BACKUP_DEBOUNCE_MS = 2000;
    const AUTO_SYNC_THROTTLE_MS = 10000;
    const VAULT_WRITE_DEBOUNCE_MS = 400;
    const VAULT_STARTUP_MIRROR_DELAY_MS = 2500;

    const SESSION_KEY_TOKEN = 'web_google_access_token';
    const SESSION_KEY_EXPIRES_AT = 'web_google_token_expires_at';
    const SESSION_KEY_USER_ID = 'web_google_token_user_id';

    const ENTRY_MODE_BASIC = 'basic';
    const ENTRY_MODE_FULL = 'full';

    function clone(value) {
        return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
    }

    function isPlainObject(value) {
        return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
    }

    function parseTimestamp(value) {
        if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : 0;
        if (typeof value === 'string' && value.trim()) {
            const asNum = Number(value);
            if (Number.isFinite(asNum) && asNum > 0 && /^\d+$/.test(value.trim())) return asNum;
            const parsed = Date.parse(value);
            return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
        }
        return 0;
    }

    function sanitizeUserId(rawId) {
        if (rawId == null) return '';
        const cleaned = String(rawId).trim().toLowerCase().replace(/[^a-z0-9._@-]+/g, '_').replace(/^_+|_+$/g, '');
        return cleaned;
    }

    function getUserIdFromUser(user) {
        if (!isPlainObject(user)) return '';
        const email = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
        if (email && email.includes('@')) return sanitizeUserId(email);
        const id = user.id != null ? String(user.id).trim() : '';
        if (id) return sanitizeUserId(id);
        const sub = user.sub != null ? String(user.sub).trim() : '';
        return sanitizeUserId(sub);
    }

    function getStateStorageKey(entryMode, user) {
        const uid = getUserIdFromUser(user);
        if (entryMode === ENTRY_MODE_FULL && uid) {
            return 'smartWalletProState:user:' + uid;
        }
        if (entryMode !== ENTRY_MODE_BASIC && uid) {
            return 'smartWalletProState:user:' + uid;
        }
        return 'smartWalletProState:basic';
    }

    function getBeforeRestoreKey(storageKey) {
        return String(storageKey || 'smartWalletProState:basic') + ':before-restore';
    }

    function getRecoveryBackupsKey(storageKey) {
        return String(storageKey || 'smartWalletProState:basic') + ':recoveryBackups';
    }

    function getEffectiveSyncTimestamp(obj) {
        if (!isPlainObject(obj)) return 0;
        const settings = isPlainObject(obj.settings) ? obj.settings : {};
        const lastModified = parseTimestamp(settings.lastModified);
        const lastBackupDate = parseTimestamp(settings.lastBackupDate);
        return Math.max(lastModified, lastBackupDate);
    }

    const SECTION_KEYS = [
        'budget',
        'accounts',
        'categories',
        'currencies',
        'salaryPlan',
        'creditCardConfigs',
        'emergencyFundConfig',
        'fireSettings',
        'preferences',
        'smsAutoSettings'
    ];

    function ensureSyncSettings(obj) {
        if (!isPlainObject(obj)) return { lastModified: 0, lastBackupDate: '', deletedIds: {}, sectionUpdatedAt: {}, preferences: {} };
        if (!isPlainObject(obj.settings)) obj.settings = {};
        if (!isPlainObject(obj.settings.deletedIds)) obj.settings.deletedIds = {};
        if (!isPlainObject(obj.settings.sectionUpdatedAt)) obj.settings.sectionUpdatedAt = {};
        if (!isPlainObject(obj.settings.preferences)) obj.settings.preferences = {};
        if (obj.settings.lastModified !== undefined && !Number.isFinite(Number(obj.settings.lastModified))) {
            obj.settings.lastModified = 0;
        }
        return obj.settings;
    }

    function extractSectionSnapshot(obj, section) {
        if (!isPlainObject(obj)) return null;
        if (section === 'budget') return obj.budget || null;
        if (section === 'accounts') {
            return {
                accountRegistry: obj.accountRegistry || [],
                acc: obj.acc || [],
                accountConfigs: obj.accountConfigs || {}
            };
        }
        if (section === 'categories') {
            return {
                cat: obj.cat || [],
                categoryBuckets: (obj.fireData && obj.fireData.categoryBuckets) || {}
            };
        }
        if (section === 'currencies') return obj.curr || [];
        if (section === 'salaryPlan') return obj.salaryPlan || null;
        if (section === 'creditCardConfigs') return obj.creditCardConfigs || null;
        if (section === 'emergencyFundConfig') return obj.emergencyFundConfig || null;
        if (section === 'fireSettings') {
            const f = isPlainObject(obj.fireData) ? obj.fireData : {};
            return {
                baseCurrency: f.baseCurrency,
                exchangeRates: f.exchangeRates || {},
                projection: f.projection || null,
                monthlyExpenseInput: f.monthlyExpenseInput,
                withdrawalRateInput: f.withdrawalRateInput,
                rateUpdatedAt: f.rateUpdatedAt || ''
            };
        }
        if (section === 'preferences') return (obj.settings && obj.settings.preferences) || {};
        if (section === 'smsAutoSettings') return obj.smsAutoSettings || null;
        return null;
    }

    function stampChangedSections(prevObj, nextObj, nowTs) {
        if (!isPlainObject(nextObj)) return nextObj;
        const ts = parseTimestamp(nowTs) || Date.now();
        const prevSec = (isPlainObject(prevObj) && isPlainObject(prevObj.settings) && isPlainObject(prevObj.settings.sectionUpdatedAt))
            ? prevObj.settings.sectionUpdatedAt
            : {};
        const nextSettings = ensureSyncSettings(nextObj);
        for (const section of SECTION_KEYS) {
            const inherited = parseTimestamp(prevSec[section]);
            const existing = parseTimestamp(nextSettings.sectionUpdatedAt[section]);
            nextSettings.sectionUpdatedAt[section] = Math.max(inherited, existing);
            if (isPlainObject(prevObj)) {
                const beforeSig = JSON.stringify(canonicalizeValue(extractSectionSnapshot(prevObj, section), ''));
                const afterSig = JSON.stringify(canonicalizeValue(extractSectionSnapshot(nextObj, section), ''));
                if (beforeSig !== afterSig) {
                    nextSettings.sectionUpdatedAt[section] = Math.max(nextSettings.sectionUpdatedAt[section], ts);
                }
            }
        }
        nextSettings.hasUserData = true;
        return nextObj;
    }

    function isUninitializedDefaultState(obj) {
        if (!isPlainObject(obj)) return true;
        const settings = isPlainObject(obj.settings) ? obj.settings : {};
        if (settings.hasUserData === true) return false;
        if (getEffectiveSyncTimestamp(obj) > 0) return false;
        if (isPlainObject(settings.deletedIds) && Object.keys(settings.deletedIds).length > 0) return false;
        if (isPlainObject(settings.sectionUpdatedAt) && Object.values(settings.sectionUpdatedAt).some(v => parseTimestamp(v) > 0)) return false;
        if (isPlainObject(settings.preferences) && Object.keys(settings.preferences).length > 0) return false;
        const nonEmptyArrays = [
            'entries', 'transactions', 'bankEntries', 'budgetHistory', 'recurring',
            'smsInbox', 'logicalBuckets', 'financialGoals', 'sinkingFunds',
            'fundingRecords', 'ledgerAudit', 'legacyLedgerLinks'
        ];
        for (const key of nonEmptyArrays) {
            if (Array.isArray(obj[key]) && obj[key].length > 0) return false;
        }
        if (isPlainObject(obj.fireData) && Array.isArray(obj.fireData.passiveIncomeSources) && obj.fireData.passiveIncomeSources.length > 0) {
            return false;
        }
        return true;
    }

    function getSectionTimestamp(obj, section, fallbackTs) {
        if (!isPlainObject(obj)) return 0;
        const secMap = isPlainObject(obj.settings) && isPlainObject(obj.settings.sectionUpdatedAt)
            ? obj.settings.sectionUpdatedAt
            : {};
        const explicit = parseTimestamp(secMap[section]);
        if (explicit > 0) return explicit;
        if (section === 'smsAutoSettings' && isPlainObject(obj.smsAutoSettings)) {
            const smsTs = parseTimestamp(obj.smsAutoSettings.updatedAt);
            if (smsTs > 0) return smsTs;
        }
        return fallbackTs;
    }

    function markRecordDeleted(obj, recordId, deletedAt) {
        if (!isPlainObject(obj) || recordId == null || String(recordId) === '') return obj;
        const ts = parseTimestamp(deletedAt) || Date.now();
        const settings = ensureSyncSettings(obj);
        const key = String(recordId);
        settings.deletedIds[key] = Math.max(parseTimestamp(settings.deletedIds[key]), ts);
        settings.lastModified = Math.max(parseTimestamp(settings.lastModified), ts);
        return obj;
    }

    function clearRecordDeleted(obj, recordId) {
        if (!isPlainObject(obj) || recordId == null || String(recordId) === '') return obj;
        const settings = ensureSyncSettings(obj);
        const key = String(recordId);
        if (Object.prototype.hasOwnProperty.call(settings.deletedIds, key)) {
            delete settings.deletedIds[key];
        }
        if (Array.isArray(obj.deletedEntryIds)) {
            obj.deletedEntryIds = obj.deletedEntryIds.filter(id => String(id) !== key);
        }
        return obj;
    }

    function normalizeDeletedMap(obj, fallbackTs) {
        const out = {};
        if (!isPlainObject(obj)) return out;
        const settings = isPlainObject(obj.settings) ? obj.settings : {};
        const deletedIds = isPlainObject(settings.deletedIds) ? settings.deletedIds : {};
        for (const [id, rawTs] of Object.entries(deletedIds)) {
            const ts = parseTimestamp(rawTs);
            if (ts > 0) out[String(id)] = ts;
        }
        // Compatibility with SmartWalletPro's legacy deletedEntryIds array
        if (Array.isArray(obj.deletedEntryIds)) {
            const entryIdsPresent = new Set(Array.isArray(obj.entries) ? obj.entries.map(e => String(e && e.id)) : []);
            const synthTs = fallbackTs > 0 ? fallbackTs : 1;
            for (const rawId of obj.deletedEntryIds) {
                const key = String(rawId);
                if (!key || entryIdsPresent.has(key)) continue;
                if (!out[key]) out[key] = synthTs;
            }
        }
        return out;
    }

    function getRecordUpdatedAt(record, fallbackTs) {
        if (!isPlainObject(record)) return fallbackTs;
        const candidates = [
            parseTimestamp(record.updatedAt),
            parseTimestamp(record.reviewedAt),
            parseTimestamp(record.modifiedAt),
            parseTimestamp(record.lastModified)
        ];
        const explicit = Math.max(...candidates);
        return explicit > 0 ? explicit : fallbackTs;
    }

    function mergeDeletedMaps(localMap, incomingMap) {
        const merged = {};
        for (const [k, v] of Object.entries(localMap || {})) {
            const ts = parseTimestamp(v);
            if (ts > 0) merged[k] = Math.max(merged[k] || 0, ts);
        }
        for (const [k, v] of Object.entries(incomingMap || {})) {
            const ts = parseTimestamp(v);
            if (ts > 0) merged[k] = Math.max(merged[k] || 0, ts);
        }
        return merged;
    }

    function mergeRecordCollection(localList, incomingList, ctx) {
        const {
            idOf,
            localTs,
            incomingTs,
            incomingIsNewer,
            localDeleted,
            incomingDeleted,
            mergedDeleted
        } = ctx;

        const localArr = Array.isArray(localList) ? localList : [];
        const incomingArr = Array.isArray(incomingList) ? incomingList : [];
        const localMap = new Map();
        const incomingMap = new Map();
        const order = [];

        const recordKey = item => {
            const raw = idOf(item);
            return raw == null || raw === '' ? null : String(raw);
        };

        for (const item of localArr) {
            if (!isPlainObject(item)) continue;
            const id = recordKey(item);
            if (!id) continue;
            if (!localMap.has(id)) order.push(id);
            localMap.set(id, item);
        }
        for (const item of incomingArr) {
            if (!isPlainObject(item)) continue;
            const id = recordKey(item);
            if (!id) continue;
            if (!localMap.has(id) && !incomingMap.has(id)) order.push(id);
            incomingMap.set(id, item);
        }

        const result = [];
        for (const id of order) {
            const hasLocal = localMap.has(id);
            const hasIncoming = incomingMap.has(id);
            const localRec = localMap.get(id);
            const incomingRec = incomingMap.get(id);
            const localRecTs = hasLocal ? getRecordUpdatedAt(localRec, localTs) : 0;
            const incomingRecTs = hasIncoming ? getRecordUpdatedAt(incomingRec, incomingTs) : 0;
            const localDelTs = parseTimestamp(localDeleted[id]);
            const incomingDelTs = parseTimestamp(incomingDeleted[id]);
            const mergedDelTs = parseTimestamp(mergedDeleted[id]);

            if (hasLocal && hasIncoming) {
                const maxRecTs = Math.max(localRecTs, incomingRecTs);
                if (mergedDelTs > maxRecTs) continue;
                if (incomingRecTs > localRecTs) result.push(clone(incomingRec));
                else if (localRecTs > incomingRecTs) result.push(clone(localRec));
                else result.push(clone(incomingIsNewer ? incomingRec : localRec));
            } else if (hasLocal) {
                if (incomingDelTs > localRecTs || mergedDelTs > localRecTs) continue;
                result.push(clone(localRec));
            } else if (hasIncoming) {
                if (localDelTs > incomingRecTs || mergedDelTs > incomingRecTs) continue;
                result.push(clone(incomingRec));
            }
        }
        return result;
    }

    function mergeStringSet(localArr, incomingArr, prefix, localTs, incomingTs, localDeleted, incomingDeleted, mergedDeleted) {
        const out = [];
        const seen = new Set();
        const localSet = new Set(Array.isArray(localArr) ? localArr.filter(x => typeof x === 'string' && x.trim()) : []);
        const incomingSet = new Set(Array.isArray(incomingArr) ? incomingArr.filter(x => typeof x === 'string' && x.trim()) : []);
        const all = [...localSet, ...incomingSet];
        for (const item of all) {
            if (seen.has(item)) continue;
            seen.add(item);
            const delKey = prefix ? prefix + ':' + item : item;
            const inLocal = localSet.has(item);
            const inIncoming = incomingSet.has(item);
            const delTs = parseTimestamp(mergedDeleted[delKey]);
            if (inLocal && inIncoming) {
                if (delTs > Math.max(localTs, incomingTs)) continue;
                out.push(item);
            } else if (inLocal) {
                if (parseTimestamp(incomingDeleted[delKey]) > localTs || delTs > localTs) continue;
                out.push(item);
            } else if (inIncoming) {
                if (parseTimestamp(localDeleted[delKey]) > incomingTs || delTs > incomingTs) continue;
                out.push(item);
            }
        }
        return out;
    }

    function mergeSmsInbox(localList, incomingList) {
        const inbox = new Map();
        const combined = [
            ...(Array.isArray(incomingList) ? incomingList : []),
            ...(Array.isArray(localList) ? localList : [])
        ];
        for (const s of combined) {
            if (!isPlainObject(s) || !s.id) continue;
            const old = inbox.get(s.id);
            if (!old || old.status === 'pending' || (s.status !== 'pending' && (s.reviewedAt || 0) >= (old.reviewedAt || 0))) {
                inbox.set(s.id, clone(s));
            }
        }
        return [...inbox.values()];
    }

    function mergeLegacyLedgerLinks(localList, incomingList) {
        const map = new Map();
        for (const r of [...(Array.isArray(incomingList) ? incomingList : []), ...(Array.isArray(localList) ? localList : [])]) {
            if (!isPlainObject(r) || !r.legacyKey) continue;
            const old = map.get(r.legacyKey);
            if (!old || (r.reviewedAt || 0) >= (old.reviewedAt || 0)) map.set(r.legacyKey, clone(r));
        }
        return [...map.values()];
    }

    function mergeAccountsRegistry(localList, incomingList, ctx) {
        const merged = mergeRecordCollection(localList, incomingList, { ...ctx, idOf: a => a.id || a.name });
        const mergedDeleted = (ctx && ctx.mergedDeleted) || {};
        const fallbackTs = Math.max((ctx && ctx.localTs) || 0, (ctx && ctx.incomingTs) || 0);
        // Filter out accounts whose ID or 'acc:<name>' was tombstoned after their last update, then deduplicate by name
        const byName = new Map();
        for (const acc of merged) {
            const accTs = getRecordUpdatedAt(acc, fallbackTs);
            const idDelTs = parseTimestamp(mergedDeleted[String(acc.id)]);
            const nameDelTs = parseTimestamp(mergedDeleted['acc:' + acc.name]);
            if (idDelTs > accTs || nameDelTs > accTs) continue;
            const prev = byName.get(acc.name);
            if (!prev) {
                byName.set(acc.name, acc);
            } else {
                const prevTs = getRecordUpdatedAt(prev, 0);
                const curTs = getRecordUpdatedAt(acc, 0);
                if (curTs > prevTs) byName.set(acc.name, acc);
            }
        }
        return [...byName.values()];
    }

    function mergeSyncStates(localObj, incomingObj, options) {
        const opts = options || {};
        if (!isPlainObject(localObj) && !isPlainObject(incomingObj)) return {};
        if (!isPlainObject(incomingObj)) return clone(localObj);
        if (!isPlainObject(localObj)) return clone(incomingObj);

        const local = clone(localObj);
        const incoming = clone(incomingObj);

        const localIsPristine = isUninitializedDefaultState(local);
        const incomingIsPristine = isUninitializedDefaultState(incoming);
        // Fresh/uninitialized device adopts the real account profile 100% cleanly without leaking fake defaults
        if (localIsPristine && !incomingIsPristine) {
            ensureSyncSettings(incoming);
            incoming.settings.hasUserData = true;
            return opts.normalize && typeof opts.normalize === 'function' ? opts.normalize(incoming) : incoming;
        }
        if (incomingIsPristine && !localIsPristine) {
            ensureSyncSettings(local);
            local.settings.hasUserData = true;
            return opts.normalize && typeof opts.normalize === 'function' ? opts.normalize(local) : local;
        }

        const localTs = getEffectiveSyncTimestamp(local);
        const incomingTs = getEffectiveSyncTimestamp(incoming);
        const incomingIsNewer = incomingTs > localTs;

        const preferIncomingSection = (section) => {
            const lTs = getSectionTimestamp(local, section, localTs);
            const iTs = getSectionTimestamp(incoming, section, incomingTs);
            if (iTs > lTs) return true;
            if (lTs > iTs) return false;
            return incomingIsNewer;
        };

        const localDeleted = normalizeDeletedMap(local, localTs);
        const incomingDeleted = normalizeDeletedMap(incoming, incomingTs);
        const mergedDeleted = mergeDeletedMaps(localDeleted, incomingDeleted);

        const baseCtx = {
            localTs,
            incomingTs,
            incomingIsNewer,
            localDeleted,
            incomingDeleted,
            mergedDeleted
        };

        const merged = {
            ...(incomingIsNewer ? local : incoming),
            ...(incomingIsNewer ? incoming : local)
        };

        // Per-section authoritative scalar configs (budget, salaryPlan, creditCard, emergencyFund)
        if (isPlainObject(local.budget) || isPlainObject(incoming.budget)) {
            merged.budget = clone(preferIncomingSection('budget')
                ? (incoming.budget || local.budget)
                : (local.budget || incoming.budget));
        }
        if (isPlainObject(local.salaryPlan) || isPlainObject(incoming.salaryPlan)) {
            merged.salaryPlan = clone(preferIncomingSection('salaryPlan')
                ? (incoming.salaryPlan || local.salaryPlan)
                : (local.salaryPlan || incoming.salaryPlan));
        }
        if (isPlainObject(local.creditCardConfigs) || isPlainObject(incoming.creditCardConfigs)) {
            merged.creditCardConfigs = clone(preferIncomingSection('creditCardConfigs')
                ? (incoming.creditCardConfigs || local.creditCardConfigs)
                : (local.creditCardConfigs || incoming.creditCardConfigs));
        }
        if (isPlainObject(local.emergencyFundConfig) || isPlainObject(incoming.emergencyFundConfig)) {
            merged.emergencyFundConfig = clone(preferIncomingSection('emergencyFundConfig')
                ? (incoming.emergencyFundConfig || local.emergencyFundConfig)
                : (local.emergencyFundConfig || incoming.emergencyFundConfig));
        }

        // SmartWalletPro core collections
        if (Array.isArray(local.entries) || Array.isArray(incoming.entries)) {
            merged.entries = mergeRecordCollection(local.entries, incoming.entries, {
                ...baseCtx,
                idOf: e => e.id
            });
        }

        if (Array.isArray(local.accountRegistry) || Array.isArray(incoming.accountRegistry)) {
            const accCtx = {
                ...baseCtx,
                incomingIsNewer: preferIncomingSection('accounts')
            };
            merged.accountRegistry = mergeAccountsRegistry(local.accountRegistry, incoming.accountRegistry, accCtx);
        }

        const idCollections = [
            'budgetHistory',
            'recurring',
            'logicalBuckets',
            'financialGoals',
            'sinkingFunds',
            'fundingRecords',
            'ledgerAudit',
            // Generic collection aliases for full cross-schema compatibility
            'transactions',
            'accounts',
            'wallets',
            'budgets',
            'debts',
            'loans',
            'transfers'
        ];

        for (const key of idCollections) {
            if (Array.isArray(local[key]) || Array.isArray(incoming[key])) {
                merged[key] = mergeRecordCollection(local[key], incoming[key], {
                    ...baseCtx,
                    idOf: item => item.id
                });
            }
        }

        // Generic `categories` can be either array of strings or array of {id,...} objects
        if (Array.isArray(local.categories) || Array.isArray(incoming.categories)) {
            const sample = [...(local.categories || []), ...(incoming.categories || [])];
            if (sample.some(x => isPlainObject(x) && x.id != null)) {
                merged.categories = mergeRecordCollection(local.categories, incoming.categories, {
                    ...baseCtx,
                    idOf: item => item.id
                });
            } else {
                merged.categories = mergeStringSet(local.categories, incoming.categories, 'cat', localTs, incomingTs, localDeleted, incomingDeleted, mergedDeleted);
            }
        }

        if (Array.isArray(local.bankEntries) || Array.isArray(incoming.bankEntries)) {
            merged.bankEntries = mergeRecordCollection(local.bankEntries, incoming.bankEntries, {
                ...baseCtx,
                idOf: item => item.legacyKey || item.id
            });
        }

        if (Array.isArray(local.smsInbox) || Array.isArray(incoming.smsInbox)) {
            merged.smsInbox = mergeSmsInbox(local.smsInbox, incoming.smsInbox);
        }

        if (Array.isArray(local.legacyLedgerLinks) || Array.isArray(incoming.legacyLedgerLinks)) {
            merged.legacyLedgerLinks = mergeLegacyLedgerLinks(local.legacyLedgerLinks, incoming.legacyLedgerLinks);
        }

        // String sets
        if (Array.isArray(local.cat) || Array.isArray(incoming.cat)) {
            merged.cat = mergeStringSet(local.cat, incoming.cat, 'cat', localTs, incomingTs, localDeleted, incomingDeleted, mergedDeleted);
        }
        if (Array.isArray(local.curr) || Array.isArray(incoming.curr)) {
            merged.curr = mergeStringSet(local.curr, incoming.curr, 'curr', localTs, incomingTs, localDeleted, incomingDeleted, mergedDeleted);
        }
        if (Array.isArray(local.acc) || Array.isArray(incoming.acc)) {
            if (Array.isArray(merged.accountRegistry) && merged.accountRegistry.length) {
                merged.acc = merged.accountRegistry.filter(a => !a.archived).map(a => a.name);
            } else {
                merged.acc = mergeStringSet(local.acc, incoming.acc, 'acc', localTs, incomingTs, localDeleted, incomingDeleted, mergedDeleted);
            }
        }
        if (Array.isArray(local.typ) || Array.isArray(incoming.typ)) {
            const byVal = new Map();
            const first = incomingIsNewer ? (local.typ || []) : (incoming.typ || []);
            const second = incomingIsNewer ? (incoming.typ || []) : (local.typ || []);
            for (const t of [...first, ...second]) {
                if (isPlainObject(t) && t.val) byVal.set(t.val, clone(t));
            }
            merged.typ = [...byVal.values()];
        }

        // Merge fireData using per-section timestamps for FIRE/FX scalars, categories, and record-level passiveIncomeSources
        if (isPlainObject(local.fireData) || isPlainObject(incoming.fireData)) {
            const lFire = isPlainObject(local.fireData) ? local.fireData : {};
            const iFire = isPlainObject(incoming.fireData) ? incoming.fireData : {};
            const fireIncomingWins = preferIncomingSection('fireSettings');
            const catIncomingWins = preferIncomingSection('categories');
            merged.fireData = {
                ...(fireIncomingWins ? lFire : iFire),
                ...(fireIncomingWins ? iFire : lFire),
                categoryBuckets: {
                    ...(catIncomingWins ? (lFire.categoryBuckets || {}) : (iFire.categoryBuckets || {})),
                    ...(catIncomingWins ? (iFire.categoryBuckets || {}) : (lFire.categoryBuckets || {}))
                },
                exchangeRates: clone(fireIncomingWins
                    ? (isPlainObject(iFire.exchangeRates) && Object.keys(iFire.exchangeRates).length ? iFire.exchangeRates : (lFire.exchangeRates || {}))
                    : (isPlainObject(lFire.exchangeRates) && Object.keys(lFire.exchangeRates).length ? lFire.exchangeRates : (iFire.exchangeRates || {})))
            };
            if (Array.isArray(lFire.passiveIncomeSources) || Array.isArray(iFire.passiveIncomeSources)) {
                merged.fireData.passiveIncomeSources = mergeRecordCollection(
                    lFire.passiveIncomeSources,
                    iFire.passiveIncomeSources,
                    { ...baseCtx, idOf: s => s.id }
                );
            }
        }

        // Merge accountConfigs cleanly aligned with merged accountRegistry (avoiding stale ghost/renamed keys)
        if (Array.isArray(merged.accountRegistry) && merged.accountRegistry.length) {
            const accIncomingWins = preferIncomingSection('accounts');
            const rawConfigs = {
                ...(accIncomingWins ? (local.accountConfigs || {}) : (incoming.accountConfigs || {})),
                ...(accIncomingWins ? (incoming.accountConfigs || {}) : (local.accountConfigs || {}))
            };
            const cleanConfigs = {};
            for (const a of merged.accountRegistry) {
                cleanConfigs[a.name] = { ...(rawConfigs[a.name] || {}), ...a };
            }
            merged.accountConfigs = cleanConfigs;
        } else if (isPlainObject(local.accountConfigs) || isPlainObject(incoming.accountConfigs)) {
            const accIncomingWins = preferIncomingSection('accounts');
            merged.accountConfigs = {
                ...(accIncomingWins ? (local.accountConfigs || {}) : (incoming.accountConfigs || {})),
                ...(accIncomingWins ? (incoming.accountConfigs || {}) : (local.accountConfigs || {}))
            };
        }

        // SMS auto settings use their own explicit updatedAt timestamp
        if (isPlainObject(local.smsAutoSettings) || isPlainObject(incoming.smsAutoSettings)) {
            const lSms = isPlainObject(local.smsAutoSettings) ? local.smsAutoSettings : null;
            const iSms = isPlainObject(incoming.smsAutoSettings) ? incoming.smsAutoSettings : null;
            if (lSms && iSms) {
                merged.smsAutoSettings = (iSms.updatedAt || 0) > (lSms.updatedAt || 0) ? clone(iSms) : clone(lSms);
            } else {
                merged.smsAutoSettings = clone(lSms || iSms);
            }
        }

        // Merge settings object including per-section timestamps and synced UI preferences
        const lSettings = isPlainObject(local.settings) ? local.settings : {};
        const iSettings = isPlainObject(incoming.settings) ? incoming.settings : {};
        const mergedSectionUpdatedAt = {};
        for (const section of SECTION_KEYS) {
            const lSec = parseTimestamp(lSettings.sectionUpdatedAt && lSettings.sectionUpdatedAt[section]);
            const iSec = parseTimestamp(iSettings.sectionUpdatedAt && iSettings.sectionUpdatedAt[section]);
            const maxSec = Math.max(lSec, iSec);
            if (maxSec > 0) mergedSectionUpdatedAt[section] = maxSec;
        }
        const prefIncomingWins = preferIncomingSection('preferences');
        const lPrefs = isPlainObject(lSettings.preferences) ? lSettings.preferences : {};
        const iPrefs = isPlainObject(iSettings.preferences) ? iSettings.preferences : {};
        const mergedPrefs = {
            ...(prefIncomingWins ? lPrefs : iPrefs),
            ...(prefIncomingWins ? iPrefs : lPrefs)
        };
        merged.settings = {
            ...(incomingIsNewer ? lSettings : iSettings),
            ...(incomingIsNewer ? iSettings : lSettings),
            deletedIds: mergedDeleted,
            sectionUpdatedAt: mergedSectionUpdatedAt,
            preferences: mergedPrefs,
            hasUserData: Boolean(lSettings.hasUserData || iSettings.hasUserData || !localIsPristine || !incomingIsPristine),
            lastModified: Math.max(localTs, incomingTs)
        };

        // Keep legacy deletedEntryIds in sync with tombstoned entries not present in merged.entries
        if (Array.isArray(merged.entries)) {
            const presentIds = new Set(merged.entries.map(e => String(e.id)));
            const legacyDel = new Set([
                ...(Array.isArray(local.deletedEntryIds) ? local.deletedEntryIds.map(String) : []),
                ...(Array.isArray(incoming.deletedEntryIds) ? incoming.deletedEntryIds.map(String) : [])
            ]);
            for (const id of Object.keys(mergedDeleted)) {
                if (!id.includes(':')) legacyDel.add(id);
            }
            merged.deletedEntryIds = [...legacyDel].filter(id => !presentIds.has(id));
        }

        if (opts.normalize && typeof opts.normalize === 'function') {
            return opts.normalize(merged);
        }
        return merged;
    }

    function canonicalizeValue(value, keyName) {
        if (Array.isArray(value)) {
            const mapped = value.map(item => canonicalizeValue(item, ''));
            // Sort ID-keyed object arrays deterministically so order differences alone don't cause false diffs
            if (mapped.length > 1 && mapped.every(x => isPlainObject(x) && (x.id != null || x.legacyKey != null))) {
                mapped.sort((a, b) => {
                    const ka = String(a.id != null ? a.id : a.legacyKey);
                    const kb = String(b.id != null ? b.id : b.legacyKey);
                    return ka.localeCompare(kb);
                });
            }
            return mapped;
        }
        if (isPlainObject(value)) {
            const out = {};
            const keys = Object.keys(value).sort();
            for (const k of keys) {
                if (keyName === 'settings' && (k === 'lastModified' || k === 'lastBackupDate' || k === 'lastSyncedAt' || k === 'sectionUpdatedAt' || k === 'hasUserData')) {
                    continue;
                }
                if (keyName === 'settings' && k === 'preferences' && isPlainObject(value[k]) && Object.keys(value[k]).length === 0) {
                    continue;
                }
                if (value[k] === undefined) continue;
                out[k] = canonicalizeValue(value[k], k);
            }
            return out;
        }
        return value;
    }

    function canonicalSyncSignature(obj) {
        if (!isPlainObject(obj)) return '';
        return JSON.stringify(canonicalizeValue(obj, ''));
    }

    function diffSyncStates(localObj, cloudObj, mergedObj) {
        const localKeyBefore = canonicalSyncSignature(localObj);
        const cloudKeyBefore = canonicalSyncSignature(cloudObj);
        const mergedKey = canonicalSyncSignature(mergedObj);
        return {
            localKeyBefore,
            cloudKeyBefore,
            mergedKey,
            localChanged: mergedKey !== localKeyBefore,
            cloudNeedsUpdate: mergedKey !== cloudKeyBefore
        };
    }

    function parseIncomingBackupJson(rawJson, validateFn) {
        if (typeof rawJson !== 'string' || !rawJson.trim()) {
            return { ok: false, reason: 'blank', data: null };
        }
        let parsed;
        try {
            parsed = JSON.parse(rawJson);
        } catch (err) {
            return { ok: false, reason: 'invalid_json', error: err, data: null };
        }
        if (!isPlainObject(parsed)) {
            return { ok: false, reason: 'not_object', data: null };
        }
        if (typeof validateFn === 'function') {
            try {
                validateFn(parsed);
            } catch (err) {
                return { ok: false, reason: 'validation_failed', error: err, data: null };
            }
        }
        return { ok: true, reason: null, data: parsed };
    }

    // --- GOOGLE DRIVE WEB HELPER ---
    function createDriveError(message, status, code) {
        const err = new Error(message);
        err.status = status;
        err.code = code;
        return err;
    }

    function createGoogleDriveWebHelper(env) {
        const cfg = env || {};
        const getSession = () => cfg.sessionStorage || (typeof sessionStorage !== 'undefined' ? sessionStorage : null);
        const getFetch = () => cfg.fetch || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
        const getGoogle = () => cfg.google || (typeof root !== 'undefined' ? root.google : null);
        const getNow = () => (typeof cfg.now === 'function' ? cfg.now() : Date.now());
        const getClientId = () => cfg.clientId || (typeof root !== 'undefined' && root.SMART_WALLET_GOOGLE_CLIENT_ID) || DEFAULT_GOOGLE_CLIENT_ID;

        function clearToken() {
            const store = getSession();
            if (!store) return;
            try {
                store.removeItem(SESSION_KEY_TOKEN);
                store.removeItem(SESSION_KEY_EXPIRES_AT);
                store.removeItem(SESSION_KEY_USER_ID);
            } catch (_) { /* ignore storage errors */ }
        }

        function saveToken(accessToken, expiresInSec, userId) {
            const store = getSession();
            const safeUid = sanitizeUserId(userId);
            if (!store || !accessToken || !safeUid) return;
            const ttlMs = Math.max(60, Number(expiresInSec) || 3500) * 1000;
            const expiresAt = getNow() + ttlMs;
            store.setItem(SESSION_KEY_TOKEN, String(accessToken));
            store.setItem(SESSION_KEY_EXPIRES_AT, String(expiresAt));
            store.setItem(SESSION_KEY_USER_ID, safeUid);
        }

        function getValidTokenForUser(expectedUserId) {
            const store = getSession();
            const safeExpected = sanitizeUserId(expectedUserId);
            if (!store || !safeExpected) return null;
            const token = store.getItem(SESSION_KEY_TOKEN);
            const expiresAt = Number(store.getItem(SESSION_KEY_EXPIRES_AT) || 0);
            const tokenUserId = sanitizeUserId(store.getItem(SESSION_KEY_USER_ID));
            if (!token) return null;
            if (!tokenUserId || tokenUserId !== safeExpected) {
                return null;
            }
            if (!Number.isFinite(expiresAt) || getNow() >= expiresAt - 30000) {
                clearToken();
                return null;
            }
            return token;
        }

        function requireTokenForUser(expectedUserId) {
            const store = getSession();
            const safeExpected = sanitizeUserId(expectedUserId);
            if (!safeExpected) {
                throw createDriveError('User account required for Drive sync', 401, 'NO_ACTIVE_USER');
            }
            const token = store ? store.getItem(SESSION_KEY_TOKEN) : null;
            const tokenUserId = store ? sanitizeUserId(store.getItem(SESSION_KEY_USER_ID)) : '';
            if (token && tokenUserId && tokenUserId !== safeExpected) {
                throw createDriveError('Drive OAuth token belongs to a different account', 401, 'TOKEN_ACCOUNT_MISMATCH');
            }
            const valid = getValidTokenForUser(safeExpected);
            if (!valid) {
                throw createDriveError('Google Drive authorization required', 401, 'DRIVE_AUTH_REQUIRED');
            }
            return valid;
        }

        function hasValidTokenForUser(expectedUserId) {
            return Boolean(getValidTokenForUser(expectedUserId));
        }

        async function handleDriveResponse(res, actionLabel) {
            if (res.status === 401) {
                clearToken();
                throw createDriveError('Google Drive session expired (401). Please re-authorize sync.', 401, 'DRIVE_AUTH_EXPIRED');
            }
            if (res.status === 403) {
                let detail = '';
                try { detail = await res.text(); } catch (_) {}
                throw createDriveError('Google Drive permission denied (403)' + (detail ? ': ' + detail.slice(0, 140) : ''), 403, 'DRIVE_FORBIDDEN');
            }
            if (!res.ok) {
                let detail = '';
                try { detail = await res.text(); } catch (_) {}
                throw createDriveError(`Google Drive ${actionLabel} failed (${res.status})` + (detail ? ': ' + detail.slice(0, 140) : ''), res.status, 'DRIVE_HTTP_ERROR');
            }
            return res;
        }

        async function listBackupFiles(token) {
            const fetchImpl = getFetch();
            if (!fetchImpl) throw createDriveError('Fetch API unavailable', 0, 'FETCH_UNAVAILABLE');
            const q = encodeURIComponent(`name = '${DRIVE_BACKUP_FILENAME}' and trashed = false`);
            const url = `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${q}&orderBy=modifiedTime%20desc&fields=files(id,name,size,modifiedTime)`;
            const res = await fetchImpl(url, {
                method: 'GET',
                headers: { Authorization: 'Bearer ' + token }
            });
            await handleDriveResponse(res, 'list');
            const payload = await res.json();
            return Array.isArray(payload && payload.files) ? payload.files : [];
        }

        async function downloadIfExists(expectedUserId) {
            const token = requireTokenForUser(expectedUserId);
            const fetchImpl = getFetch();
            const files = await listBackupFiles(token);
            if (!files.length) return null;

            // Files are ordered by modifiedTime desc; skip any 0-byte/empty file
            for (const file of files) {
                if (!file || !file.id) continue;
                const size = Number(file.size);
                if (!Number.isFinite(size) || size <= 0) continue;

                const mediaUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`;
                const res = await fetchImpl(mediaUrl, {
                    method: 'GET',
                    headers: { Authorization: 'Bearer ' + token }
                });
                await handleDriveResponse(res, 'download');
                const text = await res.text();
                if (typeof text === 'string' && text.trim()) {
                    return text;
                }
            }
            return null;
        }

        async function uploadBackup(expectedUserId, jsonData) {
            if (typeof jsonData !== 'string' || !jsonData.trim()) {
                throw createDriveError('Refusing to upload empty backup data', 400, 'EMPTY_UPLOAD');
            }
            const token = requireTokenForUser(expectedUserId);
            const fetchImpl = getFetch();
            const files = await listBackupFiles(token);

            if (files.length && files[0] && files[0].id) {
                const fileId = files[0].id;
                const updateUrl = `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=media`;
                const res = await fetchImpl(updateUrl, {
                    method: 'PATCH',
                    headers: {
                        Authorization: 'Bearer ' + token,
                        'Content-Type': 'application/json; charset=UTF-8'
                    },
                    body: jsonData
                });
                await handleDriveResponse(res, 'update');
                return { updated: true, fileId };
            }

            const boundary = 'smartwalletpro_boundary_' + getNow();
            const metadata = JSON.stringify({
                name: DRIVE_BACKUP_FILENAME,
                parents: ['appDataFolder'],
                mimeType: 'application/json'
            });
            const body =
                `--${boundary}\r\n` +
                'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
                metadata + '\r\n' +
                `--${boundary}\r\n` +
                'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
                jsonData + '\r\n' +
                `--${boundary}--`;

            const createUrl = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';
            const res = await fetchImpl(createUrl, {
                method: 'POST',
                headers: {
                    Authorization: 'Bearer ' + token,
                    'Content-Type': `multipart/related; boundary=${boundary}`
                },
                body
            });
            await handleDriveResponse(res, 'create');
            let created = null;
            try { created = await res.json(); } catch (_) {}
            return { updated: false, fileId: created && created.id ? created.id : null };
        }

        function requestOAuthToken(scope, options) {
            return new Promise((resolve, reject) => {
                const g = getGoogle();
                if (!g || !g.accounts || !g.accounts.oauth2 || typeof g.accounts.oauth2.initTokenClient !== 'function') {
                    reject(createDriveError('Google Identity Services script is not loaded.', 0, 'GIS_UNAVAILABLE'));
                    return;
                }
                const opts = options || {};
                const client = g.accounts.oauth2.initTokenClient({
                    client_id: getClientId(),
                    scope,
                    hint: opts.hint || undefined,
                    callback: (resp) => {
                        if (!resp || resp.error) {
                            reject(createDriveError(resp && (resp.error_description || resp.error) || 'Google authorization failed', 401, 'OAUTH_ERROR'));
                            return;
                        }
                        if (!resp.access_token) {
                            reject(createDriveError('No access token returned by Google', 401, 'OAUTH_NO_TOKEN'));
                            return;
                        }
                        resolve(resp);
                    },
                    error_callback: (err) => {
                        reject(createDriveError((err && err.message) || 'Google authorization popup closed', 401, 'OAUTH_POPUP_ERROR'));
                    }
                });
                client.requestAccessToken({ prompt: opts.prompt !== undefined ? opts.prompt : '' });
            });
        }

        async function fetchGoogleUserInfo(accessToken) {
            const fetchImpl = getFetch();
            if (!fetchImpl) throw createDriveError('Fetch API unavailable', 0, 'FETCH_UNAVAILABLE');
            const res = await fetchImpl('https://www.googleapis.com/oauth2/v3/userinfo', {
                method: 'GET',
                headers: { Authorization: 'Bearer ' + accessToken }
            });
            if (!res.ok) throw createDriveError('Failed to fetch Google profile', res.status, 'USERINFO_ERROR');
            const info = await res.json();
            return {
                id: info.email || info.sub || '',
                sub: info.sub || '',
                email: info.email || '',
                name: info.name || info.email || 'User',
                photo: info.picture || ''
            };
        }

        async function signInWithGoogleProfile() {
            const resp = await requestOAuthToken(PROFILE_SCOPES, { prompt: 'select_account' });
            const profile = await fetchGoogleUserInfo(resp.access_token);
            if (!profile.email) {
                throw createDriveError('Verified Gmail address is required', 401, 'EMAIL_MISSING');
            }
            return profile;
        }

        async function authorizeDriveForUser(expectedUserId, emailHint) {
            const safeExpected = sanitizeUserId(expectedUserId);
            if (!safeExpected) throw createDriveError('Sign in with Google first', 401, 'NO_ACTIVE_USER');
            const scope = `${PROFILE_SCOPES} ${DRIVE_SCOPE}`;
            const resp = await requestOAuthToken(scope, { hint: emailHint || undefined, prompt: '' });
            // Verify the authorized Google account matches the signed-in account
            try {
                const info = await fetchGoogleUserInfo(resp.access_token);
                const actualUid = getUserIdFromUser(info);
                if (actualUid && actualUid !== safeExpected) {
                    clearToken();
                    throw createDriveError('Selected Google account does not match the currently signed-in account.', 401, 'TOKEN_ACCOUNT_MISMATCH');
                }
            } catch (err) {
                if (err && err.code === 'TOKEN_ACCOUNT_MISMATCH') throw err;
            }
            saveToken(resp.access_token, resp.expires_in, safeExpected);
            return resp.access_token;
        }

        return {
            BACKUP_FILE_NAME: DRIVE_BACKUP_FILENAME,
            DRIVE_SCOPE,
            PROFILE_SCOPES,
            clearToken,
            saveToken,
            getValidTokenForUser,
            requireTokenForUser,
            hasValidTokenForUser,
            downloadIfExists,
            uploadBackup,
            signInWithGoogleProfile,
            authorizeDriveForUser
        };
    }

    // --- OFFLINE LOCAL DEVICE VAULT (IndexedDB) ---
    function createLocalDeviceVault(env) {
        const cfg = env || {};
        const getIndexedDB = () => ('indexedDB' in cfg ? cfg.indexedDB : (typeof indexedDB !== 'undefined' ? indexedDB : undefined));
        const getNavigator = () => ('navigator' in cfg ? cfg.navigator : (typeof navigator !== 'undefined' ? navigator : undefined));
        const getSetTimeout = () => ('setTimeout' in cfg ? cfg.setTimeout : (typeof setTimeout === 'function' ? setTimeout : undefined));
        const getClearTimeout = () => ('clearTimeout' in cfg ? cfg.clearTimeout : (typeof clearTimeout === 'function' ? clearTimeout : undefined));
        const getNow = () => (typeof cfg.now === 'function' ? cfg.now() : Date.now());
        const writeDebounceMs = Number.isFinite(cfg.writeDebounceMs) ? cfg.writeDebounceMs : VAULT_WRITE_DEBOUNCE_MS;
        const startupDelayMs = Number.isFinite(cfg.startupDelayMs) ? cfg.startupDelayMs : VAULT_STARTUP_MIRROR_DELAY_MS;

        let dbPromise = null;
        let persistenceRequested = false;
        const writeTimers = new Map();
        let startupMirrorTimer = null;

        function isSupported() {
            return typeof getIndexedDB() !== 'undefined' && getIndexedDB() !== null;
        }

        function requestPersistenceOnce() {
            if (persistenceRequested) return Promise.resolve(false);
            persistenceRequested = true;
            try {
                const nav = getNavigator();
                if (nav && nav.storage && typeof nav.storage.persist === 'function') {
                    return Promise.resolve(nav.storage.persist()).catch(() => false);
                }
            } catch (_) { /* ignore */ }
            return Promise.resolve(false);
        }

        function openDb() {
            if (!isSupported()) return Promise.resolve(null);
            if (dbPromise) return dbPromise;
            dbPromise = new Promise((resolve) => {
                try {
                    const idb = getIndexedDB();
                    const req = idb.open(VAULT_DB_NAME, VAULT_DB_VERSION);
                    req.onupgradeneeded = (event) => {
                        const db = event.target.result;
                        if (!db.objectStoreNames.contains(VAULT_STORE_NAME)) {
                            db.createObjectStore(VAULT_STORE_NAME, { keyPath: 'key' });
                        }
                    };
                    req.onsuccess = () => resolve(req.result);
                    req.onerror = () => { dbPromise = null; resolve(null); };
                    req.onblocked = () => resolve(null);
                } catch (_) {
                    dbPromise = null;
                    resolve(null);
                }
            });
            return dbPromise;
        }

        async function read(storageKey) {
            if (!storageKey || !isSupported()) return null;
            const db = await openDb();
            if (!db) return null;
            return new Promise((resolve) => {
                try {
                    const tx = db.transaction(VAULT_STORE_NAME, 'readonly');
                    const store = tx.objectStore(VAULT_STORE_NAME);
                    const req = store.get(String(storageKey));
                    req.onsuccess = () => resolve(req.result || null);
                    req.onerror = () => resolve(null);
                } catch (_) {
                    resolve(null);
                }
            });
        }

        async function writeImmediate(storageKey, json, entryMode) {
            if (!storageKey || typeof json !== 'string' || !json.trim() || !isSupported()) return false;
            const db = await openDb();
            if (!db) return false;
            return new Promise((resolve) => {
                try {
                    const tx = db.transaction(VAULT_STORE_NAME, 'readwrite');
                    const store = tx.objectStore(VAULT_STORE_NAME);
                    const record = {
                        key: String(storageKey),
                        json,
                        entryMode: entryMode || ENTRY_MODE_BASIC,
                        updatedAt: getNow()
                    };
                    const req = store.put(record);
                    req.onsuccess = () => resolve(true);
                    req.onerror = () => resolve(false);
                } catch (_) {
                    resolve(false);
                }
            });
        }

        function write(storageKey, json, entryMode) {
            if (!storageKey || typeof json !== 'string' || !json.trim() || !isSupported()) return;
            const setT = getSetTimeout();
            const clearT = getClearTimeout();
            if (typeof setT !== 'function') {
                writeImmediate(storageKey, json, entryMode);
                return;
            }
            if (writeTimers.has(storageKey) && typeof clearT === 'function') {
                clearT(writeTimers.get(storageKey));
            }
            const timer = setT(() => {
                writeTimers.delete(storageKey);
                writeImmediate(storageKey, json, entryMode);
            }, writeDebounceMs);
            writeTimers.set(storageKey, timer);
        }

        function scheduleStartupMirror(storageKey, getJsonFn, entryMode) {
            if (!storageKey || typeof getJsonFn !== 'function' || !isSupported()) return;
            const setT = getSetTimeout();
            const clearT = getClearTimeout();
            if (startupMirrorTimer && typeof clearT === 'function') {
                clearT(startupMirrorTimer);
                startupMirrorTimer = null;
            }
            if (typeof setT !== 'function') return;
            startupMirrorTimer = setT(() => {
                startupMirrorTimer = null;
                try {
                    const json = getJsonFn();
                    if (typeof json === 'string' && json.trim()) {
                        writeImmediate(storageKey, json, entryMode);
                    }
                } catch (_) { /* ignore */ }
            }, startupDelayMs);
        }

        function cancelPendingWrites() {
            const clearT = getClearTimeout();
            if (typeof clearT === 'function') {
                for (const timer of writeTimers.values()) clearT(timer);
                if (startupMirrorTimer) clearT(startupMirrorTimer);
            }
            writeTimers.clear();
            startupMirrorTimer = null;
        }

        return {
            DB_NAME: VAULT_DB_NAME,
            STORE_NAME: VAULT_STORE_NAME,
            isSupported,
            requestPersistenceOnce,
            read,
            write,
            writeImmediate,
            scheduleStartupMirror,
            cancelPendingWrites
        };
    }

    // --- SYNC STATE MACHINE / ORCHESTRATOR ---
    function createSyncController(options) {
        const opts = options || {};
        const setT = opts.setTimeout || (typeof setTimeout === 'function' ? setTimeout : null);
        const clearT = opts.clearTimeout || (typeof clearTimeout === 'function' ? clearTimeout : null);
        const getNow = opts.now || (() => Date.now());
        const debounceMs = Number.isFinite(opts.debounceMs) ? opts.debounceMs : AUTO_BACKUP_DEBOUNCE_MS;
        const throttleMs = Number.isFinite(opts.throttleMs) ? opts.throttleMs : AUTO_SYNC_THROTTLE_MS;

        let activeEntryMode = ENTRY_MODE_BASIC;
        let activeUser = null;
        let loadedStateStorageKey = null;
        let accountGeneration = 1;
        let pendingUploadTimer = null;
        let lastSyncStartedAt = 0;

        function getActiveStorageKey() {
            return getStateStorageKey(activeEntryMode, activeUser);
        }

        function getLoadedStorageKey() {
            return loadedStateStorageKey;
        }

        function getAccountGeneration() {
            return accountGeneration;
        }

        function setLoadedStorageKey(key) {
            loadedStateStorageKey = key;
        }

        function cancelPendingCloudUpload() {
            if (pendingUploadTimer && typeof clearT === 'function') {
                clearT(pendingUploadTimer);
            }
            pendingUploadTimer = null;
        }

        function switchAccountScope(entryMode, user) {
            const prevKey = getActiveStorageKey();
            const nextMode = entryMode === ENTRY_MODE_FULL && getUserIdFromUser(user) ? ENTRY_MODE_FULL : ENTRY_MODE_BASIC;
            const nextUser = nextMode === ENTRY_MODE_FULL ? clone(user) : null;
            const nextKey = getStateStorageKey(nextMode, nextUser);
            const changed = nextKey !== prevKey || nextMode !== activeEntryMode;
            activeEntryMode = nextMode;
            activeUser = nextUser;
            if (changed) {
                accountGeneration += 1;
                cancelPendingCloudUpload();
                lastSyncStartedAt = 0;
            }
            return { storageKey: nextKey, changed, generation: accountGeneration };
        }

        function canSaveCurrentState() {
            if (!loadedStateStorageKey) return false;
            return getActiveStorageKey() === loadedStateStorageKey;
        }

        function scheduleAutoCloudBackup(uploadFn) {
            cancelPendingCloudUpload();
            if (activeEntryMode !== ENTRY_MODE_FULL || !getUserIdFromUser(activeUser)) return false;
            if (!canSaveCurrentState()) return false;
            const capturedGen = accountGeneration;
            const capturedKey = getActiveStorageKey();
            const run = () => {
                pendingUploadTimer = null;
                if (capturedGen !== accountGeneration || capturedKey !== getActiveStorageKey() || !canSaveCurrentState()) {
                    return;
                }
                uploadFn({ generation: capturedGen, storageKey: capturedKey, user: activeUser });
            };
            if (typeof setT === 'function') {
                pendingUploadTimer = setT(run, debounceMs);
            } else {
                run();
            }
            return true;
        }

        function shouldRunThrottledSync(force) {
            const now = getNow();
            if (!force && now - lastSyncStartedAt < throttleMs) return false;
            lastSyncStartedAt = now;
            return true;
        }

        function applyAutoSyncPayload(params) {
            const {
                success,
                rawCloudJson,
                requestGeneration,
                expectedStorageKey,
                getLocalState,
                validateIncoming,
                normalizeMerged,
                applyAndRenderState,
                persistMergedState,
                rollbackState,
                uploadMergedState,
                syncTimestampOnly
            } = params;

            // Reject stale responses after an account switch
            if (requestGeneration !== undefined && requestGeneration !== accountGeneration) {
                return { status: 'ignored_stale_generation' };
            }
            if (expectedStorageKey && expectedStorageKey !== getActiveStorageKey()) {
                return { status: 'ignored_account_mismatch' };
            }
            if (!canSaveCurrentState()) {
                return { status: 'ignored_unloaded_scope' };
            }
            if (!success) {
                return { status: 'sync_failed' };
            }

            const localState = getLocalState();
            if (rawCloudJson == null || (typeof rawCloudJson === 'string' && !rawCloudJson.trim())) {
                // Only push local state up when it contains real user data (never upload an empty pristine default shell)
                if (!isUninitializedDefaultState(localState) && typeof uploadMergedState === 'function') {
                    uploadMergedState(localState);
                    return { status: 'cloud_empty_pushed_local' };
                }
                return { status: 'cloud_and_local_empty' };
            }

            const parsed = parseIncomingBackupJson(rawCloudJson, validateIncoming);
            if (!parsed.ok) {
                return { status: 'invalid_cloud_json', reason: parsed.reason, error: parsed.error };
            }

            const cloudState = parsed.data;
            const localTs = getEffectiveSyncTimestamp(localState);
            const cloudTs = getEffectiveSyncTimestamp(cloudState);
            const mergedState = mergeSyncStates(localState, cloudState, { normalize: normalizeMerged });
            const diff = diffSyncStates(localState, cloudState, mergedState);

            if (diff.localChanged) {
                const previousSnapshot = clone(localState);
                try {
                    applyAndRenderState(mergedState);
                    persistMergedState(mergedState);
                } catch (err) {
                    if (typeof rollbackState === 'function') {
                        rollbackState(previousSnapshot, err);
                    }
                    return { status: 'rolled_back_on_error', error: err };
                }
                if (diff.cloudNeedsUpdate && typeof uploadMergedState === 'function') {
                    uploadMergedState(mergedState);
                }
                return { status: 'merged_applied', diff, mergedState };
            }

            if (diff.cloudNeedsUpdate) {
                if (typeof uploadMergedState === 'function') {
                    uploadMergedState(mergedState);
                }
                return { status: 'pushed_local_to_cloud', diff, mergedState };
            }

            const syncedTs = Math.max(localTs, cloudTs);
            if (syncedTs > localTs && typeof syncTimestampOnly === 'function') {
                syncTimestampOnly(syncedTs);
            }
            return { status: 'already_in_sync', diff, syncedTs };
        }

        return {
            getActiveStorageKey,
            getLoadedStorageKey,
            setLoadedStorageKey,
            getAccountGeneration,
            getEntryMode: () => activeEntryMode,
            getActiveUser: () => activeUser,
            switchAccountScope,
            canSaveCurrentState,
            cancelPendingCloudUpload,
            scheduleAutoCloudBackup,
            shouldRunThrottledSync,
            applyAutoSyncPayload
        };
    }

    const GoogleDriveWebHelper = createGoogleDriveWebHelper();
    const LocalDeviceVault = createLocalDeviceVault();

    return {
        DRIVE_BACKUP_FILENAME,
        DEFAULT_GOOGLE_CLIENT_ID,
        DRIVE_SCOPE,
        PROFILE_SCOPES,
        VAULT_DB_NAME,
        VAULT_STORE_NAME,
        AUTO_BACKUP_DEBOUNCE_MS,
        AUTO_SYNC_THROTTLE_MS,
        VAULT_WRITE_DEBOUNCE_MS,
        VAULT_STARTUP_MIRROR_DELAY_MS,
        SESSION_KEY_TOKEN,
        SESSION_KEY_EXPIRES_AT,
        SESSION_KEY_USER_ID,
        ENTRY_MODE_BASIC,
        ENTRY_MODE_FULL,
        sanitizeUserId,
        getUserIdFromUser,
        getStateStorageKey,
        getBeforeRestoreKey,
        getRecoveryBackupsKey,
        getEffectiveSyncTimestamp,
        ensureSyncSettings,
        SECTION_KEYS,
        stampChangedSections,
        isUninitializedDefaultState,
        markRecordDeleted,
        clearRecordDeleted,
        mergeSyncStates,
        canonicalSyncSignature,
        diffSyncStates,
        parseIncomingBackupJson,
        createGoogleDriveWebHelper,
        createLocalDeviceVault,
        createSyncController,
        GoogleDriveWebHelper,
        LocalDeviceVault
    };
});
