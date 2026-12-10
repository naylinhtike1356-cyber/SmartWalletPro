/* Shared, side-effect-free ledger rules. Names are labels; account IDs are identities. */
(function (root, factory) {
    const engine = factory();
    if (typeof module === 'object' && module.exports) module.exports = engine;
    else root.WalletEngine = engine;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';
    const VERSION = 3;
    const clone = x => JSON.parse(JSON.stringify(x));
    const finite = x => typeof x === 'number' && Number.isFinite(x);
    const round = x => Math.round((x + Number.EPSILON) * 1000000) / 1000000;
    const roleList = ['operating', 'cash', 'savings', 'emergency', 'sinking', 'credit_card'];
    function requireThat(test, message) { if (!test) throw new Error(message); }
    function dateValid(s) {
        if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
        const d = new Date(s + 'T12:00:00Z');
        return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
    }
    function localDate(d = new Date()) {
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
    let lastId = 0;
    function uid() { lastId = Math.max(Date.now() * 1000, lastId + 1); return lastId; }
    function role(name) {
        const s = name.toLowerCase();
        if (/credit|card|အကြွေး|카드/.test(s)) return 'credit_card';
        if (/emergency|အရေးပေါ်/.test(s)) return 'emergency';
        if (/saving|ငွေစု|စုငွေ|적금|예금/.test(s)) return 'savings';
        if (/sinking|sinking fun|flex fund/.test(s)) return 'sinking';
        if (/cash|ငွေသား/.test(s)) return 'cash';
        return 'operating';
    }
    function accountId(name, used) {
        let hash = 2166136261;
        for (const c of name) { hash ^= c.codePointAt(0); hash = Math.imul(hash, 16777619); }
        const base = 'acc_' + (hash >>> 0).toString(16);
        let id = base, n = 1;
        while (used.has(id)) id = base + '_' + n++;
        return id;
    }
    function rejectUnsafeKeys(x) {
        if (!x || typeof x !== 'object') return;
        for (const k of Object.keys(x)) {
            requireThat(!['__proto__', 'prototype', 'constructor'].includes(k), 'မမှန်သော backup key: ' + k);
            rejectUnsafeKeys(x[k]);
        }
    }
    function transfer(e) { return e.typeVal === 'tra' || (e.beh === 0 && !!e.toAccount); }
    function legs(e) {
        const from = e.fromAmount === undefined ? e.amount : e.fromAmount;
        const fromCurrency = e.fromCurrency || e.currency;
        const toCurrency = e.toCurrency || e.currency;
        const to = e.toAmount === undefined ? e.amount : e.toAmount;
        return {from, to, fromCurrency, toCurrency, fee: e.fee || 0};
    }
    function validateEntry(e, records, historical = false) {
        requireThat(e && typeof e === 'object', 'စာရင်းပုံစံ မမှန်ပါ');
        requireThat((typeof e.id === 'string' && !!e.id) || (finite(e.id) && Number.isSafeInteger(e.id)), 'စာရင်း ID မမှန်ပါ');
        requireThat(dateValid(e.date), 'ရက်စွဲ မမှန်ပါ');
        requireThat(finite(e.amount) && e.amount > 0, 'ပမာဏသည် သုညထက်ကြီးရပါမည်');
        requireThat(typeof e.currency === 'string' && /^[A-Z]{3,8}$/.test(e.currency), 'ငွေကြေး မမှန်ပါ');
        requireThat(typeof e.account === 'string' && e.account.trim(), 'မူလအကောင့် ရွေးပါ');
        requireThat([1, -1, 0].includes(e.beh), 'ဝင်/ထွက် အမျိုးအစား မမှန်ပါ');
        if (e.typeVal === 'inc') requireThat(e.beh === 1, 'ဝင်ငွေ အမျိုးအစား မကိုက်ပါ');
        if (e.typeVal === 'exp') requireThat(e.beh === -1, 'အသုံးစရိတ် အမျိုးအစား မကိုက်ပါ');
        if (transfer(e)) {
            const l = legs(e);
            requireThat(e.beh === 0 && typeof e.toAccount === 'string' && e.toAccount.trim(), 'လက်ခံအကောင့် ရွေးပါ');
            requireThat(e.accountId && e.toAccountId ? e.accountId !== e.toAccountId : e.account !== e.toAccount, 'အကောင့်အတူတူသို့ လွှဲမရပါ');
            requireThat(finite(l.from) && l.from > 0 && finite(l.to) && l.to > 0 && finite(l.fee) && l.fee >= 0, 'လွှဲငွေ/လက်ခံငွေ/ဝန်ဆောင်ခ မမှန်ပါ');
            requireThat(e.amount === l.from && e.currency === l.fromCurrency, 'လွှဲထွက်ပမာဏနှင့် မူလငွေကြေး မကိုက်ပါ');
            requireThat(/^[A-Z]{3,8}$/.test(l.fromCurrency) && /^[A-Z]{3,8}$/.test(l.toCurrency), 'လွှဲငွေကြေး မမှန်ပါ');
            requireThat(l.fromCurrency !== l.toCurrency || l.from === l.to, 'ငွေကြေးတူလျှင် ဝန်ဆောင်ခမပါသော လွှဲငွေနှစ်ဖက် တူရပါမည်');
            requireThat(l.fromCurrency === l.toCurrency || (e.toAmount !== undefined && e.toCurrency), 'ငွေကြေးမတူလျှင် လက်ခံပမာဏနှင့် ငွေကြေး ဖြည့်ပါ');
        } else if (e.beh === 0) {
            requireThat(e.typeVal === 'adj' && finite(e.adjustmentSignedAmount) && Math.abs(e.adjustmentSignedAmount) === e.amount, 'လက်ခံအကောင့်မပါသော လွှဲမှု သို့မဟုတ် ညှိမှတ်တမ်း မမှန်ပါ');
        }
        if (records && !historical) {
            const a = records.find(a => a.id === e.accountId);
            const b = records.find(a => a.id === e.toAccountId);
            requireThat(a && !a.archived, 'အသုံးပြုနေသော အကောင့် ရွေးပါ');
            requireThat(a.currency === (transfer(e) ? legs(e).fromCurrency : e.currency), 'မူလအကောင့်၏ ငွေကြေးနှင့် မကိုက်ပါ');
            if (transfer(e)) requireThat(b && !b.archived && b.currency === legs(e).toCurrency, 'လက်ခံအကောင့်နှင့် ငွေကြေး မကိုက်ပါ');
        }
        return e;
    }
    function validate(d) {
        requireThat(d && typeof d === 'object' && !Array.isArray(d), 'Backup ပုံစံ မမှန်ပါ');
        rejectUnsafeKeys(d);
        requireThat(d.schemaVersion === undefined || (Number.isInteger(d.schemaVersion) && d.schemaVersion >= 1 && d.schemaVersion <= VERSION), 'Backup schema ကို ဤ App က မဖတ်နိုင်ပါ');
        requireThat(Array.isArray(d.entries), 'Backup တွင် entries စာရင်း လိုပါသည်');
        for (const k of ['acc', 'cat', 'curr', 'typ', 'recurring', 'budgetHistory', 'bankEntries', 'logicalBuckets', 'financialGoals', 'sinkingFunds', 'accountRegistry', 'smsInbox', 'ledgerAudit', 'deletedEntryIds', 'fundingRecords', 'legacyLedgerLinks']) {
            requireThat(d[k] === undefined || Array.isArray(d[k]), k + ' စာရင်းပုံစံ မမှန်ပါ');
        }
        for (const k of ['acc', 'cat', 'curr']) if (d[k]) requireThat(d[k].every(x => typeof x === 'string' && !!x.trim()), k + ' တွင် အမည်မမှန်ပါ');
        for (const k of ['budget', 'fireData', 'accountConfigs', 'salaryPlan', 'creditCardConfigs', 'emergencyFundConfig', 'smsAutoSettings', 'settings']) {
            requireThat(d[k] === undefined || (d[k] && typeof d[k] === 'object' && !Array.isArray(d[k])), k + ' ပုံစံ မမှန်ပါ');
        }
        if (d.settings && d.settings.deletedIds !== undefined) {
            requireThat(d.settings.deletedIds && typeof d.settings.deletedIds === 'object' && !Array.isArray(d.settings.deletedIds), 'settings.deletedIds ပုံစံ မမှန်ပါ');
        }
        const ids = new Set();
        if (d.smsAutoSettings) {
            const s=d.smsAutoSettings, ruleIds=new Set();
            requireThat(typeof s.enabled==='boolean' && Array.isArray(s.rules) && finite(s.updatedAt) && s.updatedAt>=0, 'SMS အော်တို သတ်မှတ်ချက် မမှန်ပါ');
            s.rules.forEach(r=>{
                requireThat(r && typeof r.id==='string' && !ruleIds.has(r.id) && typeof r.sender==='string' && validSmsSender(r.sender) && typeof r.accountId==='string' && ['both','inc','exp'].includes(r.mode) && typeof r.enabled==='boolean' && typeof r.token==='string' && (!r.token || /^[0-9*Xx-]{2,24}$/.test(r.token)), 'SMS နံပါတ်/အကောင့် သတ်မှတ်ချက် မမှန်ပါ');
                ruleIds.add(r.id);
            });
        }
        d.entries.forEach(e => { validateEntry(e, null, true); requireThat(!ids.has(String(e.id)), 'စာရင်း ID ထပ်နေပါသည်'); ids.add(String(e.id)); });
        if (d.budget) {
            requireThat(d.budget.limit === undefined || (finite(d.budget.limit) && d.budget.limit >= 0), 'ဘတ်ဂျက်ပမာဏ မမှန်ပါ');
            if (d.budget.start || d.budget.end) requireThat(dateValid(d.budget.start) && dateValid(d.budget.end) && d.budget.start <= d.budget.end, 'ဘတ်ဂျက်ကာလ မမှန်ပါ');
        }
        const recordIds = new Set(), recordNames = new Set();
        (d.accountRegistry || []).forEach(a => {
            requireThat(a && typeof a.id === 'string' && typeof a.name === 'string' && !!a.name.trim() && /^[A-Z]{3,8}$/.test(a.currency) && roleList.includes(a.role), 'အကောင့်သတ်မှတ်ချက် မမှန်ပါ');
            requireThat(!recordIds.has(a.id) && !recordNames.has(a.name), 'အကောင့် ID/အမည် ထပ်နေပါသည်');
            recordIds.add(a.id); recordNames.add(a.name);
        });
        (d.logicalBuckets || []).forEach(b => requireThat(b && typeof b.id === 'string' && finite(b.balance) && b.balance >= 0, 'ရန်ပုံငွေ သတ်မှတ်ချက် မမှန်ပါ'));
        (d.financialGoals || []).forEach(g => requireThat(g && finite(g.target) && g.target > 0 && finite(g.monthlyContribution) && g.monthlyContribution >= 0, 'ပန်းတိုင်ပမာဏ မမှန်ပါ'));
        (d.fundingRecords || []).forEach(r => requireThat(r && typeof r.bucketId === 'string' && finite(r.amount) && r.amount !== 0 && dateValid(r.date) && /^[A-Z]{3,8}$/.test(r.currency), 'ရန်ပုံငွေထည့်မှတ်တမ်း မမှန်ပါ'));
        const legacyKeys = new Set(), linkedKeys = new Set();
        (d.bankEntries || []).forEach(r => {
            requireThat(r && typeof r === 'object' && !Array.isArray(r), 'Ledger အဟောင်းပုံစံ မမှန်ပါ');
            if (r.legacyKey !== undefined) {
                requireThat(typeof r.legacyKey === 'string' && !!r.legacyKey && !legacyKeys.has(r.legacyKey), 'Ledger အဟောင်း ID ထပ်နေပါသည်');
                legacyKeys.add(r.legacyKey);
            }
        });
        (d.legacyLedgerLinks || []).forEach(r => {
            requireThat(r && typeof r.legacyKey === 'string' && !linkedKeys.has(r.legacyKey) && ['import','link','fx','archive','pending'].includes(r.action) && finite(r.reviewedAt), 'Ledger ချိတ်ဆက်မှု မမှန်ပါ');
            requireThat(['archive','pending'].includes(r.action) || ((typeof r.entryId === 'string' || finite(r.entryId)) && typeof r.accountId === 'string'), 'Ledger စာရင်းချိတ်ဆက်မှု မပြည့်စုံပါ');
            linkedKeys.add(r.legacyKey);
        });
        if (d.salaryPlan && d.salaryPlan.rules !== undefined) requireThat(Array.isArray(d.salaryPlan.rules) && d.salaryPlan.rules.every(r => r && ['fixed','percentage'].includes(r.type) && finite(r.value) && r.value >= 0), 'လစာခွဲဝေမှုစည်းမျဉ်း မမှန်ပါ');
        if (d.fireData) {
            requireThat(d.fireData.passiveIncomeSources === undefined || Array.isArray(d.fireData.passiveIncomeSources), 'ဝင်ငွေလမ်းကြောင်းပုံစံ မမှန်ပါ');
            requireThat(d.fireData.exchangeRates === undefined || (d.fireData.exchangeRates && typeof d.fireData.exchangeRates === 'object' && !Array.isArray(d.fireData.exchangeRates)), 'လဲလှယ်နှုန်းပုံစံ မမှန်ပါ');
        }
        return d;
    }
    function normalize(input) {
        validate(input);
        const d = clone(input);
        d.schemaVersion = VERSION;
        d.acc = [...new Set(d.acc || [])];
        d.cat = [...new Set(d.cat || [])];
        d.curr = [...new Set(d.curr || [])];
        d.accountRegistry = d.accountRegistry || [];
        d.accountConfigs = d.accountConfigs || {};
        d.deletedEntryIds = d.deletedEntryIds || [];
        d.settings = (d.settings && typeof d.settings === 'object' && !Array.isArray(d.settings)) ? d.settings : {};
        d.settings.deletedIds = (d.settings.deletedIds && typeof d.settings.deletedIds === 'object' && !Array.isArray(d.settings.deletedIds)) ? d.settings.deletedIds : {};
        d.smsInbox = d.smsInbox || [];
        d.smsAutoSettings = d.smsAutoSettings || {enabled:false,rules:[],updatedAt:0};
        d.smsAutoSettings.rules.forEach(r=>{r.sender=normalizeSmsSender(r.sender);});
        d.ledgerAudit = d.ledgerAudit || [];
        d.legacyLedgerLinks = d.legacyLedgerLinks || [];
        const legacyKeys = new Set((d.bankEntries || []).map(r=>r.legacyKey).filter(Boolean));
        d.bankEntries = (d.bankEntries || []).map(r=>{
            if (r.legacyKey) return r;
            const key=accountId('legacy:'+JSON.stringify([r.id??null,r.date??'',r.type??'',r.amount??null,r.currency??'',r.desc??'']),legacyKeys).replace(/^acc_/,'legacy_');
            let unique=key,n=1;while(legacyKeys.has(unique))unique=key+'_'+n++;
            legacyKeys.add(unique);return {...r,legacyKey:unique};
        });
        const names = [...d.acc];
        d.entries.forEach(e => { names.push(e.account); if (transfer(e)) names.push(e.toAccount); });
        const used = new Set(d.accountRegistry.map(a => a.id));
        [...new Set(names)].forEach(name => {
            if (d.accountRegistry.some(a => a.name === name)) return;
            const currencies = d.entries.filter(e => e.account === name || e.toAccount === name).map(e => e.account === name ? legs(e).fromCurrency : legs(e).toCurrency);
            const cfg = d.accountConfigs[name] || {};
            const id = accountId(name, used); used.add(id);
            d.accountRegistry.push({id, name, role: cfg.role || role(name), currency: cfg.currency || currencies[0] || (/မြန်မာ|kbz|mmk/i.test(name) ? 'MMK' : 'KRW'), archived: !d.acc.includes(name)});
        });
        const byId = id => d.accountRegistry.find(a => a.id === id);
        const byName = name => d.accountRegistry.find(a => a.name === name);
        d.entries.forEach(e => {
            const a = byId(e.accountId) || byName(e.account);
            requireThat(a, 'မူလအကောင့် ID ကို မတွေ့ပါ');
            e.accountId = a.id; e.account = a.name;
            if (transfer(e)) {
                const b = byId(e.toAccountId) || byName(e.toAccount);
                requireThat(b, 'လက်ခံအကောင့် ID ကို မတွေ့ပါ');
                e.toAccountId = b.id; e.toAccount = b.name;
            }
            if (!d.curr.includes(e.currency)) d.curr.push(e.currency);
            if (e.toCurrency && !d.curr.includes(e.toCurrency)) d.curr.push(e.toCurrency);
            if (e.category && !d.cat.includes(e.category)) d.cat.push(e.category);
        });
        d.accountRegistry.forEach(a => {
            d.accountConfigs[a.name] = {...d.accountConfigs[a.name], ...a};
            if (!d.curr.includes(a.currency)) d.curr.push(a.currency);
        });
        d.acc = d.accountRegistry.filter(a => !a.archived).map(a => a.name);
        (d.logicalBuckets || []).forEach(b => {
            const a = byId(b.physicalAccountId) || byName(b.physicalAcc);
            if (a) { b.physicalAccountId = a.id; b.physicalAcc = a.name; }
            else delete b.physicalAccountId;
        });
        (d.recurring || []).forEach(r => {
            const a = byId(r.accountId) || byName(r.fromAccount || r.account);
            const b = byId(r.toAccountId) || byName(r.toAccount);
            if (a) { r.accountId = a.id; r.fromAccount = a.name; r.account = a.name; }
            if (b) { r.toAccountId = b.id; r.toAccount = b.name; }
        });
        return d;
    }
    function postings(e) {
        if (transfer(e)) {
            const l = legs(e);
            return [{id: e.accountId, account: e.account, currency: l.fromCurrency, amount: -l.from - l.fee}, {id: e.toAccountId, account: e.toAccount, currency: l.toCurrency, amount: l.to}];
        }
        return [{id: e.accountId, account: e.account, currency: e.currency, amount: e.typeVal === 'adj' ? e.adjustmentSignedAmount : e.amount * e.beh}];
    }
    function balances(d) {
        const result = Object.create(null);
        (d.accountRegistry || []).forEach(a => { result[a.name] = {}; });
        (d.entries || []).forEach(e => postings(e).forEach(p => {
            if (!result[p.account]) result[p.account] = {};
            result[p.account][p.currency] = round((result[p.account][p.currency] || 0) + p.amount);
        }));
        return result;
    }
    function totals(entries) {
        const result = {};
        const add = (c, k, n) => { if (!result[c]) result[c] = {income: 0, expense: 0, transfer: 0, fees: 0}; result[c][k] = round(result[c][k] + n); };
        entries.forEach(e => {
            if (transfer(e)) { const l = legs(e); add(l.fromCurrency, 'transfer', l.from); add(l.fromCurrency, 'expense', l.fee); add(l.fromCurrency, 'fees', l.fee); }
            else if (e.beh === 1) add(e.currency, 'income', e.amount);
            else if (e.beh === -1) add(e.currency, 'expense', e.amount);
        });
        return result;
    }
    function categoryBucket(name, overrides = {}) {
        if (Object.prototype.hasOwnProperty.call(overrides,name) && ['needs','wants','savings','exclude'].includes(overrides[name])) return overrides[name];
        const s = String(name || '').toLowerCase();
        if (/exclude|not budget|not personal|မိသားစု|ထောက်ပံ့|ကျော်ရန်|လွှဲပေး|လွှဲငွေ/.test(s)) return 'exclude';
        if (/saving|invest|stock|share|loan|debt|interest|적금|예금|주식|펀드|စုငွေ|ငွေစု|ရင်းနှီးမြှုပ်နှံ|အကြွေး|ချေးငွေ/.test(s)) return 'savings';
        if (/food|transport|rent|bill|health|grocery|fee|education|ဆေး|ကားခ|အိမ်လခ|စားစရိတ်|ဖုန်းဘေ|ကျောင်းလခ|လျှပ်စစ်|ရေဖိုး/.test(s)) return 'needs';
        if (/shop|entertainment|lotto|cafe|coffee|movie|travel|gift|အပျော်|ဈေးဝယ်|ရုပ်ရှင်|လက်ဆောင်/.test(s)) return 'wants';
        return 'needs';
    }
    function bucket(d, e) { return e.bucket || categoryBucket(e.category, (d.fireData || {}).categoryBuckets || {}); }
    function budgetBreakdown(d, b = d.budget) {
        const result = {spent: 0, living: 0, savings: 0, excluded: 0, transfers: 0, cardPayments: 0, fees: 0};
        const inRange = e => e.date >= b.start && e.date <= b.end;
        d.entries.filter(inRange).forEach(e => {
            if (transfer(e)) {
                const l = legs(e);
                if (l.fromCurrency === b.currency) {
                    result.transfers += l.from; result.fees += l.fee; result.living += l.fee;
                    const to = (d.accountRegistry || []).find(a => a.id === e.toAccountId);
                    if (to && to.role === 'credit_card') result.cardPayments += l.from;
                }
            } else if (e.currency === b.currency && e.beh === -1) {
                const k = bucket(d, e);
                result[k === 'exclude' ? 'excluded' : (k === 'savings' ? 'savings' : 'living')] += e.amount;
            }
        });
        result.spent = round(result.living + (b.scope === 'living' ? 0 : result.savings));
        return result;
    }
    function snapshot(d, b, now = new Date().toISOString()) {
        return {policyVersion: VERSION, calculatedAt: now, scope: b.scope || 'all', breakdown: budgetBreakdown(d, b), entryIds: d.entries.filter(e => e.date >= b.start && e.date <= b.end).map(e => e.id)};
    }
    function budgetDays(b, today = localDate()) {
        if (!dateValid(b.start) || !dateValid(b.end)) return {state: 'invalid', days: 0};
        const state = today < b.start ? 'future' : today > b.end ? 'ended' : 'active';
        const start = today < b.start ? b.start : today;
        return {state, days: state === 'ended' ? 0 : Math.round((Date.parse(b.end + 'T12:00:00Z') - Date.parse(start + 'T12:00:00Z')) / 86400000) + 1};
    }
    function advanceBudget(b) {
        requireThat(dateValid(b.start) && dateValid(b.end) && b.start <= b.end, 'ဘတ်ဂျက်ကာလ မမှန်ပါ');
        const start = new Date(b.end + 'T12:00:00'); start.setDate(start.getDate()+1);
        const anchor = b.cycleAnchorDay || start.getDate();
        const next = new Date(start.getFullYear(), start.getMonth()+1, 1, 12);
        const last = new Date(next.getFullYear(),next.getMonth()+1,0).getDate();
        next.setDate(Math.min(anchor,last)); next.setDate(next.getDate()-1);
        return {...b, start:localDate(start), end:localDate(next), cycleAnchorDay:anchor};
    }
    function createEntry(d, raw) {
        const e = {...raw, id: raw.id || uid(), updatedAt: Date.now()};
        const a = d.accountRegistry.find(a => a.id === e.accountId || a.name === e.account);
        const b = d.accountRegistry.find(a => a.id === e.toAccountId || a.name === e.toAccount);
        if (a) { e.accountId = a.id; e.account = a.name; }
        if (transfer(e) && b) { e.toAccountId = b.id; e.toAccount = b.name; }
        validateEntry(e, d.accountRegistry);
        if (e.goalBucketId) {
            const target = (d.logicalBuckets || []).find(b => b.id === e.goalBucketId);
            requireThat(transfer(e) && target && target.physicalAccountId === e.toAccountId, 'ပန်းတိုင်၏ ငွေစုအကောင့်သို့သာ လွှဲနိုင်ပါသည်');
        }
        if (e.fromBucketId) {
            const source = (d.logicalBuckets || []).find(b => b.id === e.fromBucketId);
            requireThat(transfer(e) && source && source.physicalAccountId === e.accountId, 'ထုတ်ယူမည့်ရန်ပုံငွေနှင့် မူလအကောင့် မကိုက်ပါ');
        }
        return e;
    }
    function salary(d, plan = d.salaryPlan) {
        const salaryAmount = Number(plan.netSalaryExpected) || 0;
        const rules = plan.rules || [];
        const fixed = rules.filter(r => r.type === 'fixed').reduce((s, r) => s + Number(r.value), 0);
        const base = plan.percentageBase === 'remaining' ? Math.max(0, salaryAmount - fixed) : salaryAmount;
        const rows = rules.map(r => ({...r, amount: r.type === 'percentage' ? round(base * Number(r.value) / 100) : Number(r.value)}));
        const total = round(rows.reduce((s, r) => s + r.amount, 0));
        const errors = [];
        if (!finite(salaryAmount) || salaryAmount <= 0) errors.push('လစာပမာဏ မမှန်ပါ');
        if (!(Number.isInteger(plan.salaryDay) && plan.salaryDay >= 1 && plan.salaryDay <= 31)) errors.push('လစာရက် ၁ မှ ၃၁ အတွင်း ဖြစ်ရပါမည်');
        if (rows.some(r => !finite(r.amount) || r.amount < 0 || !['fixed', 'percentage'].includes(r.type))) errors.push('ခွဲဝေမှုစည်းမျဉ်း မမှန်ပါ');
        if (total > salaryAmount) errors.push('လစာထက် ' + round(total - salaryAmount).toLocaleString() + ' ' + plan.currency + ' ပိုခွဲထားပါသည်');
        const missing = rows.filter(r => !['b_operating', 'b_wants'].includes(r.bucketId) && !(d.logicalBuckets || []).some(b => b.id === r.bucketId));
        if (missing.length) errors.push('မရှိသော ရန်ပုံငွေသို့ ခွဲဝေထားပါသည်');
        return {rows, total, remaining: round(salaryAmount - total), errors};
    }
    function funded(d, bucketId, month, currency) {
        const allocations = (d.fundingRecords || []).filter(r=>r.bucketId===bucketId&&r.date.startsWith(month)&&r.currency===currency).reduce((sum,r)=>sum+r.amount,0);
        return round(d.entries.filter(e => e.date.startsWith(month) && transfer(e)).reduce((sum, e) => {
            const l = legs(e);
            if (e.goalBucketId === bucketId && l.toCurrency === currency) sum += l.to;
            if (e.fromBucketId === bucketId && l.fromCurrency === currency) sum -= l.from;
            return sum;
        }, allocations));
    }
    function safeToSpend(d, today = localDate()) {
        const c = d.budget.currency, bal = balances(d);
        let operatingCash = 0, ccDue = 0;
        d.accountRegistry.forEach(a => {
            const n = (bal[a.name] || {})[c] || 0;
            if (!a.archived && ['operating', 'cash'].includes(a.role)) operatingCash += n;
            if (a.role === 'credit_card') ccDue += Math.max(0, -n);
        });
        const month = today.slice(0, 7);
        const goalsDue = (d.financialGoals || []).filter(g => g.currency === c).reduce((s, g) => s + Math.max(0, g.monthlyContribution - funded(d, g.bucketId, month, c)), 0);
        const fixedBills = (d.recurring || []).filter(r => r.type === 'exp' && (r.currency || c) === c && Number(r.day) >= Number(today.slice(8)) && !d.entries.some(e => e.recurrenceKey === r.id + ':' + month)).reduce((s, r) => s + r.amount, 0);
        const ef = (d.logicalBuckets || []).find(b => b.purpose === 'emergency');
        const efAccount = ef && d.accountRegistry.find(a => a.id === ef.physicalAccountId);
        const efCurrent = ef && efAccount && efAccount.currency === c ? ef.balance : 0;
        const efTarget = ((d.emergencyFundConfig || {}).monthlyLivingTarget || 0) * ((d.emergencyFundConfig || {}).targetMonths || 0);
        const efDue = ef && efAccount && efAccount.currency === c && !(d.financialGoals || []).some(g => g.bucketId === ef.id) ? Math.min(200000, Math.max(0, efTarget - efCurrent)) : 0;
        return {operatingCash: round(operatingCash), ccDue: round(ccDue), fixedBills: round(fixedBills), goalsDue: round(goalsDue), efDue, safeToSpend: round(operatingCash - ccDue - fixedBills - goalsDue - efDue), currency: c};
    }
    function duplicateCandidates(d) {
        const groups = new Map();
        d.entries.forEach(e => {
            if (transfer(e) || e.beh === 0) return;
            const key = [e.date, e.currency, e.amount].join('|');
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(e);
        });
        const pairs = [];
        groups.forEach(group => group.filter(e => e.beh === -1).forEach(a => group.filter(e => e.beh === 1 && e.accountId !== a.accountId).forEach(b => pairs.push({fromId: a.id, toId: b.id, from: a.account, to: b.account, amount: a.amount, currency: a.currency, date: a.date}))));
        return pairs;
    }
    function reconcilePair(input, fromId, toId) {
        const d = normalize(input), a = d.entries.find(e => String(e.id) === String(fromId)), b = d.entries.find(e => String(e.id) === String(toId));
        requireThat(a && b && !transfer(a) && !transfer(b) && a.beh === -1 && b.beh === 1 && a.accountId !== b.accountId && a.currency === b.currency && a.amount === b.amount && a.date === b.date, 'တွဲဖက်လွှဲမှု မကိုက်ပါ');
        const entry = {id:uid(),updatedAt:Date.now(),date: a.date, accountId: a.accountId, toAccountId: b.accountId, account: a.account, toAccount: b.account, amount: a.amount, currency: a.currency, category: 'မိမိအကောင့်ချင်း လွှဲငွေ', typeVal: 'tra', beh: 0, bucket: 'exclude', sourceEntryIds: [a.id, b.id]};
        validateEntry(entry, null, true);
        const before = balances(d);
        d.entries = d.entries.filter(e => e !== a && e !== b); d.entries.push(entry);
        d.deletedEntryIds.push(String(a.id), String(b.id));
        d.settings = d.settings || { deletedIds: {} };
        d.settings.deletedIds = d.settings.deletedIds || {};
        const reconciledAt = Date.now();
        d.settings.deletedIds[String(a.id)] = reconciledAt;
        d.settings.deletedIds[String(b.id)] = reconciledAt;
        d.ledgerAudit.push({id: uid(), action: 'reconcile-transfer', at: new Date().toISOString(), originals: [a, b], replacementId: entry.id});
        requireThat(JSON.stringify(before) === JSON.stringify(balances(d)), 'စာရင်းလက်ကျန် မကိုက်သဖြင့် မပေါင်းနိုင်ပါ');
        return d;
    }
    function renameAccount(input, id, name) {
        const d = normalize(input), a = d.accountRegistry.find(a => a.id === id);
        requireThat(a && typeof name === 'string' && name.trim() && !d.accountRegistry.some(x => x.id !== id && x.name.trim() === name.trim()), 'အကောင့်အမည် ထပ်နေသည် သို့မဟုတ် မမှန်ပါ');
        const old = a.name; a.name = name.trim();
        if (d.accountConfigs[old]) { d.accountConfigs[a.name] = d.accountConfigs[old]; delete d.accountConfigs[old]; }
        d.acc = d.acc.map(x => x === old ? a.name : x);
        d.entries.forEach(e => { if (e.accountId === id) e.account = a.name; if (e.toAccountId === id) e.toAccount = a.name; });
        (d.logicalBuckets || []).forEach(b => { if (b.physicalAccountId === id) b.physicalAcc = a.name; });
        (d.recurring || []).forEach(r => { if (r.accountId === id) r.account = r.fromAccount = a.name; if (r.toAccountId === id) r.toAccount = a.name; });
        return normalize(d);
    }
    function accountUsage(input, id) {
        const d = normalize(input), a = d.accountRegistry.find(x => x.id === id);
        if (!a) return { exists: false, entries: 0, buckets: 0, recurring: 0, smsRules: 0, total: 0 };
        const entryCount = (d.entries || []).filter(e => e.accountId === id || e.toAccountId === id || e.account === a.name || e.toAccount === a.name).length;
        const bucketCount = (d.logicalBuckets || []).filter(b => b.physicalAccountId === id || b.physicalAcc === a.name).length;
        const recurringCount = (d.recurring || []).filter(r => r.accountId === id || r.toAccountId === id || r.account === a.name || r.fromAccount === a.name || r.toAccount === a.name).length;
        const smsRuleCount = ((d.smsAutoSettings && d.smsAutoSettings.rules) || []).filter(r => r.accountId === id).length;
        return { exists: true, account: a, entries: entryCount, buckets: bucketCount, recurring: recurringCount, smsRules: smsRuleCount, total: entryCount + bucketCount + recurringCount + smsRuleCount };
    }
    function deleteAccount(input, id) {
        const d = normalize(input), usage = accountUsage(d, id);
        requireThat(usage.exists, 'အကောင့်ကို မတွေ့ပါ');
        requireThat(d.accountRegistry.length > 1, 'အနည်းဆုံး အကောင့် ၁ ခု ချန်ထားရပါမည်');
        if (usage.entries > 0) {
            throw new Error(`ဤအကောင့်တွင် စာရင်း ${usage.entries} ခု ရှိနေသောကြောင့် တိုက်ရိုက်ဖျက်မရပါ။ လက်ကျန်မပျက်အောင် 'ပိတ်ထားသောအကောင့် (Archived)' လုပ်ထားနိုင်ပါသည်။`);
        }
        if (usage.buckets > 0) {
            throw new Error(`ဤအကောင့်နှင့် ရန်ပုံငွေ ${usage.buckets} ခု ချိတ်ဆက်ထားပါသည်။ ရန်ပုံငွေချိတ်ဆက်မှု အရင်ပြောင်းပါ။`);
        }
        if (usage.recurring > 0) {
            throw new Error(`ဤအကောင့်နှင့် လစဉ်ပုံသေစရိတ် ${usage.recurring} ခု ချိတ်ဆက်ထားပါသည်။ လစဉ်စရိတ် အရင်ဖျက်ပါ။`);
        }
        if (usage.smsRules > 0) {
            throw new Error(`ဤအကောင့်နှင့် SMS အော်တို ${usage.smsRules} ခု ချိတ်ဆက်ထားပါသည်။ SMS အော်တိုချိတ်ဆက်မှု အရင်ဖယ်ပါ။`);
        }
        const a = usage.account;
        d.accountRegistry = d.accountRegistry.filter(x => x.id !== id);
        d.acc = d.accountRegistry.filter(x => !x.archived).map(x => x.name);
        if (d.accountConfigs && Object.prototype.hasOwnProperty.call(d.accountConfigs, a.name)) {
            delete d.accountConfigs[a.name];
        }
        const deletedAt = Date.now();
        d.settings = d.settings || { deletedIds: {} };
        d.settings.deletedIds = d.settings.deletedIds || {};
        d.settings.deletedIds[String(a.id)] = deletedAt;
        d.settings.deletedIds['acc:' + a.name] = deletedAt;
        d.ledgerAudit.push({ id: uid(), action: 'delete-account', at: new Date().toISOString(), accountId: a.id, accountName: a.name });
        return normalize(d);
    }
    function linkBucket(input, bucketId, accountId) {
        const d = normalize(input), b = (d.logicalBuckets || []).find(b => b.id === bucketId), a = d.accountRegistry.find(a => a.id === accountId);
        requireThat(b && a && !a.archived && ['savings', 'emergency', 'sinking'].includes(a.role), 'ရန်ပုံငွေအတွက် ငွေစုအကောင့် ရွေးပါ');
        const before = balances(d);
        d.ledgerAudit.push({id: uid(), action: 'link-bucket', at: new Date().toISOString(), bucketId, previousAccount: b.physicalAcc, accountId});
        b.physicalAccountId = a.id; b.physicalAcc = a.name;
        const goal = (d.financialGoals || []).find(g => g.bucketId === b.id);
        requireThat(!goal || goal.currency === a.currency, 'ပန်းတိုင်နှင့် ငွေစုအကောင့်၏ ငွေကြေး မကိုက်ပါ');
        validateAllocations(d, [a.id]);
        requireThat(JSON.stringify(before) === JSON.stringify(balances(d)), 'လက်ကျန် မကိုက်ပါ');
        return d;
    }
    function validateAllocations(d, accountIds) {
        const bal = balances(d);
        accountIds.filter(Boolean).forEach(id => {
            const a = d.accountRegistry.find(a => a.id === id);
            if (!a) return;
            const allocated = (d.logicalBuckets || []).filter(b => b.physicalAccountId === id).reduce((s,b) => s+b.balance,0);
            requireThat(allocated <= Math.max(0,(bal[a.name] || {})[a.currency] || 0) + 0.000001, a.name + ': ခွဲဝေထားသော ရန်ပုံငွေထက် အကောင့်လက်ကျန် နည်းသွားမည်။ ထုတ်ယူမည့် ရန်ပုံငွေကို ရွေးပါ');
        });
    }
    function allocate(input, bucketId, amount, date = localDate()) {
        const d = normalize(input), b = (d.logicalBuckets || []).find(b=>b.id===bucketId);
        const a = b && d.accountRegistry.find(a=>a.id===b.physicalAccountId);
        requireThat(a && !a.archived && finite(amount) && amount !== 0 && dateValid(date), 'ခွဲဝေငွေ၊ အကောင့်နှင့် ရက်စွဲ မမှန်ပါ');
        requireThat(b.balance + amount >= 0, 'ရန်ပုံငွေ လက်ကျန် မလုံလောက်ပါ');
        const before=balances(d);
        b.balance=round(b.balance+amount);
        validateAllocations(d,[a.id]);
        d.fundingRecords=d.fundingRecords||[];
        d.fundingRecords.push({id:uid(),bucketId,accountId:a.id,date,currency:a.currency,amount});
        d.ledgerAudit.push({id:uid(),action:'allocate-existing-savings',bucketId,amount,date,accountId:a.id});
        requireThat(JSON.stringify(before)===JSON.stringify(balances(d)),'အကောင့်လက်ကျန် မကိုက်ပါ');
        return d;
    }
    function accountLedger(d, options = {}) {
        const currency=options.currency||'MMK',account=options.accountId||'all';
        const selected=(d.accountRegistry||[]).filter(a=>a.currency===currency&&(account==='all'||a.id===account));
        requireThat(account==='all'||selected.length===1,'Ledger အကောင့်ကို မတွေ့ပါ');
        const ids=new Set(selected.map(a=>a.id)),start=options.start||'0000-01-01',end=options.end||'9999-12-31';
        const all=[];
        for(const e of d.entries) {
            const movements=postings(e).filter(p=>p.currency===currency&&ids.has(p.id));
            if(!movements.length)continue;
            const amount=round(movements.reduce((s,p)=>s+p.amount,0)),l=legs(e);
            const internal=transfer(e)&&ids.has(e.accountId)&&ids.has(e.toAccountId)&&l.fromCurrency===currency&&l.toCurrency===currency;
            const kind=e.typeVal==='adj'?'adjustment':internal?'internal':transfer(e)?(ids.has(e.toAccountId)?'transfer_in':'transfer_out'):e.beh===1?'income':'expense';
            all.push({entryId:e.id,date:e.date,amount,kind,principal:transfer(e)?(kind==='transfer_in'?l.to:l.from):e.amount,fee:transfer(e)&&ids.has(e.accountId)&&l.fromCurrency===currency?l.fee:0,accountId:e.accountId,toAccountId:e.toAccountId,account:e.account,toAccount:e.toAccount||'',currency,category:e.category||'General',merchant:e.merchant||'',note:e.note||''});
        }
        all.sort((a,b)=>a.date.localeCompare(b.date)||String(a.entryId).localeCompare(String(b.entryId),'en',{numeric:true}));
        const opening=round(all.filter(r=>r.date<start).reduce((s,r)=>s+r.amount,0));
        let running=opening,incoming=0,outgoing=0,adjustments=0;
        const rows=all.filter(r=>r.date>=start&&r.date<=end).map(r=>{
            running=round(running+r.amount);
            if(r.kind==='adjustment')adjustments+=r.amount;
            else if(r.amount>0)incoming+=r.amount;else outgoing-=r.amount;
            return {...r,balance:running};
        });
        return {currency,accountIds:[...ids],balance:round(all.reduce((s,r)=>s+r.amount,0)),opening,closing:running,incoming:round(incoming),outgoing:round(outgoing),adjustments:round(adjustments),rows};
    }
    function legacyCandidates(d, legacyKey, accountId) {
        const r=d.bankEntries.find(r=>r.legacyKey===legacyKey),a=d.accountRegistry.find(a=>a.id===accountId);
        requireThat(r&&a&&a.currency==='MMK','Ledger အဟောင်းနှင့် MMK အကောင့် ရွေးပါ');
        if(r.currency&&r.currency!=='MMK')return [];
        const sign=r.type==='inc'?1:r.type==='exp'?-1:0;
        return accountLedger(d,{accountId,currency:'MMK',start:r.date,end:r.date}).rows.filter(p=>p.kind!=='adjustment'&&p.amount===sign*r.amount);
    }
    function resolveLegacy(input, legacyKey, choice) {
        const d=normalize(input),r=d.bankEntries.find(r=>r.legacyKey===legacyKey);
        requireThat(r,'Ledger အဟောင်းကို မတွေ့ပါ');
        const previous=d.legacyLedgerLinks.find(x=>x.legacyKey===legacyKey);
        requireThat(!previous||previous.action==='pending','ဤစာရင်းကို စစ်ဆေးပြီးပါပြီ။ ထပ်မထည့်ပါ');
        const action=choice.action;
        requireThat(['import','link','fx','archive'].includes(action),'Ledger လုပ်ဆောင်ချက် ရွေးပါ');
        const record={legacyKey,action,reviewedAt:Math.max(Date.now(),(previous?.reviewedAt||0)+1)};
        if(action!=='archive') {
            const a=d.accountRegistry.find(a=>a.id===choice.accountId);
            requireThat(a&&a.currency==='MMK','မြန်မာငွေ အကောင့်ရွေးပါ');
            requireThat(choice.currency==='MMK'&&(!r.currency||r.currency==='MMK'),'အဟောင်းစာရင်း၏ ငွေကြေးကို MMK ဟု အတည်ပြုပါ');
            requireThat(dateValid(r.date)&&finite(r.amount)&&r.amount>0&&['inc','exp'].includes(r.type),'အဟောင်း ရက်စွဲ/ပမာဏ/ဝင်ထွက် မမှန်ပါ');
            record.accountId=a.id;
            if(action==='link') {
                const match=legacyCandidates(d,legacyKey,a.id).find(p=>String(p.entryId)===String(choice.entryId));
                requireThat(match,'ရက်စွဲ၊ ငွေကြေး၊ အကောင့်နှင့် ပမာဏတူသော စာရင်းကိုသာ ချိတ်ပါ');
                record.entryId=match.entryId;
            } else if(action==='import') {
                requireThat(!a.archived,'အကောင့်ဟောင်းကို အသုံးပြုရန် အရင်ဖွင့်ပါ');
                const id='mmk_'+legacyKey;
                requireThat(!d.entries.some(e=>String(e.id)===id)&&!d.deletedEntryIds.includes(id),'ဤအဟောင်းစာရင်းကို ထည့်/ဖျက်ပြီးပါပြီ။ Recovery ကို စစ်ပါ');
                const e=createEntry(d,{id,date:r.date,accountId:a.id,account:a.name,currency:'MMK',amount:r.amount,typeVal:r.type,beh:r.type==='inc'?1:-1,category:choice.category||'General',merchant:r.desc||'',note:'Ledger အဟောင်းမှ ပြောင်းရွှေ့',source:'legacy-mmk-ledger',legacyLedgerKeys:[legacyKey],bucket:choice.bucket||'needs'});
                d.entries.push(e);record.entryId=e.id;
            } else {
                const old=d.entries.find(e=>String(e.id)===String(choice.entryId));
                requireThat(r.type==='inc'&&old&&!transfer(old)&&old.beh===-1&&old.currency!=='MMK'&&old.date===r.date,'ရက်တူသော နိုင်ငံခြားငွေ ထွက်ငွေကို ရွေးပါ');
                requireThat(!d.legacyLedgerLinks.some(x=>x.action==='fx'&&String(x.entryId)===String(old.id)),'ဤပို့ငွေကို ချိတ်ပြီးပါပြီ');
                const fee=Number(choice.fee||0),principal=round(old.amount-fee);
                requireThat(finite(fee)&&fee>=0&&principal>0,'ဝန်ဆောင်ခသည် မူလဖြတ်ငွေထက် နည်းရပါမည်');
                const replacement=createEntry(d,{...old,amount:principal,fromAmount:principal,fromCurrency:old.currency,toAccount:a.name,toAccountId:a.id,toAmount:r.amount,toCurrency:'MMK',typeVal:'tra',beh:0,fee,bucket:'exclude',category:'မြန်မာဘဏ်သို့ လွှဲငွေ',legacyLedgerKeys:[...(old.legacyLedgerKeys||[]),legacyKey]});
                d.entries[d.entries.indexOf(old)]=replacement;record.entryId=replacement.id;
                record.originalEntry=clone(old);
            }
            validateAllocations(d,[a.id,d.entries.find(e=>e.id===record.entryId)?.accountId]);
        }
        d.legacyLedgerLinks=d.legacyLedgerLinks.filter(x=>x.legacyKey!==legacyKey);d.legacyLedgerLinks.push(record);
        d.ledgerAudit.push({id:uid(),action:'legacy-ledger-'+action,legacyKey,entryId:record.entryId,at:new Date().toISOString(),original:clone(r),originalEntry:record.originalEntry});
        return normalize(d);
    }
    function reopenLegacy(input, legacyKey) {
        const d=normalize(input),record=d.legacyLedgerLinks.find(r=>r.legacyKey===legacyKey);
        requireThat(record&&['archive','link'].includes(record.action),'ငွေပြောင်းပြီးသော စာရင်းကို ပင်မမှတ်တမ်းနှင့် Recovery မှ စစ်ပါ');
        d.ledgerAudit.push({id:uid(),action:'reopen-legacy-review',at:new Date().toISOString(),originalDecision:clone(record)});
        d.legacyLedgerLinks=d.legacyLedgerLinks.map(r=>r!==record?r:{legacyKey,action:'pending',reviewedAt:Math.max(Date.now(),record.reviewedAt+1)});
        return d;
    }
    function merge(local, native) {
        if (!native || !Array.isArray(native.entries)) return normalize(local);
        const d = {...native, ...local};
        d.deletedEntryIds = [...new Set([...(local.deletedEntryIds || []), ...(native.deletedEntryIds || [])].map(String))];
        const deleted = new Set(d.deletedEntryIds), map = new Map();
        [...(native.entries || []), ...local.entries].forEach(e => {
            const old = map.get(String(e.id));
            if (!deleted.has(String(e.id)) && (!old || (e.updatedAt || 0) >= (old.updatedAt || 0))) map.set(String(e.id), e);
        });
        d.entries = [...map.values()];
        const inbox = new Map();
        [...(native.smsInbox || []), ...(local.smsInbox || [])].forEach(s => {
            const old = inbox.get(s.id);
            if (!old || old.status === 'pending' || (s.status !== 'pending' && (s.reviewedAt||0)>=(old.reviewedAt||0))) inbox.set(s.id, s);
        });
        d.smsInbox = [...inbox.values()];
        if (native.smsAutoSettings && (!local.smsAutoSettings || native.smsAutoSettings.updatedAt>local.smsAutoSettings.updatedAt)) d.smsAutoSettings=native.smsAutoSettings;
        const audit=new Map();
        [...(native.ledgerAudit||[]),...(local.ledgerAudit||[])].forEach(r=>audit.set(String(r.id),r));
        d.ledgerAudit=[...audit.values()];
        const legacyLinks=new Map();
        [...(native.legacyLedgerLinks||[]),...(local.legacyLedgerLinks||[])].forEach(r=>{
            const old=legacyLinks.get(r.legacyKey);if(!old||r.reviewedAt>=old.reviewedAt)legacyLinks.set(r.legacyKey,r);
        });
        d.legacyLedgerLinks=[...legacyLinks.values()];
        const mergedDeletedIds = { ...((native.settings && native.settings.deletedIds) || {}), ...((local.settings && local.settings.deletedIds) || {}) };
        for (const [k, v] of Object.entries((native.settings && native.settings.deletedIds) || {})) {
            mergedDeletedIds[k] = Math.max(Number(mergedDeletedIds[k] || 0), Number(v || 0));
        }
        d.settings = {
            ...(native.settings || {}),
            ...(local.settings || {}),
            deletedIds: mergedDeletedIds,
            lastModified: Math.max(Number((local.settings && local.settings.lastModified) || 0), Number((native.settings && native.settings.lastModified) || 0))
        };
        return normalize(d);
    }
    function normalizeSmsSender(value) {
        const s=String(value||'').trim();
        if (/^[+0-9() .-]+$/.test(s)) {
            const digits=s.replace(/\D/g,'');
            if (s.startsWith('+82')||s.startsWith('0082')) {
                const local=digits.slice(s.startsWith('0082')?4:2);
                return local.length===8&&local.startsWith('1')?local:local.startsWith('0')?local:'0'+local;
            }
            return digits;
        }
        return s.toUpperCase().replace(/\s+/g,'');
    }
    function validSmsSender(value) {return /^(?:[0-9]{4,16}|[A-Z][A-Z0-9_.-]{1,31})$/.test(normalizeSmsSender(value));}
    return {VERSION, clone, round, uid, role, dateValid, localDate, transfer, legs, validate, validateEntry, normalize, normalizeSmsSender, validSmsSender, postings, balances, totals, categoryBucket, bucket, budgetBreakdown, snapshot, budgetDays, advanceBudget, createEntry, salary, funded, safeToSpend, duplicateCandidates, reconcilePair, renameAccount, accountUsage, deleteAccount, linkBucket, validateAllocations, allocate, accountLedger, legacyCandidates, resolveLegacy, reopenLegacy, merge};
});
