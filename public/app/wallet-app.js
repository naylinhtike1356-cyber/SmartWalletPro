/* Integration for the offline WebView UI. All monetary mutations go through WalletEngine. */
(function () {
    'use strict';
    const E = WalletEngine, S = WalletSync, $ = id => document.getElementById(id);
    const syncCtrl = S.createSyncController();
    const webDrive = S.GoogleDriveWebHelper;
    const vault = S.LocalDeviceVault;
    let pendingNativeSyncMeta = null;
    let syncInProgress = false;
    let lastSyncedLabel = '';
    let lastSyncError = '';
    let visibilityListenersBound = false;

    function getNativeBridge() {
        if (typeof AndroidBridge !== 'undefined' && AndroidBridge) return AndroidBridge;
        if (typeof Android !== 'undefined' && Android) return Android;
        return null;
    }
    function isNativeAndroid() {
        const b = getNativeBridge();
        return Boolean(b && (b.autoBackupToCloud || b.autoSyncFromCloud || b.getWalletData || b.googleLogin));
    }
    function hasNativeCloudDrive() {
        const b = getNativeBridge();
        return Boolean(b && (typeof b.autoBackupToCloud === 'function' || typeof b.autoSyncFromCloud === 'function'));
    }
    function hasMeaningfulWalletData(d) {
        if (!d || typeof d !== 'object') return false;
        if (Array.isArray(d.entries) && d.entries.length > 0) return true;
        if (Array.isArray(d.bankEntries) && d.bankEntries.length > 0) return true;
        if (Array.isArray(d.budgetHistory) && d.budgetHistory.length > 0) return true;
        if (Array.isArray(d.recurring) && d.recurring.length > 0) return true;
        if (Array.isArray(d.smsInbox) && d.smsInbox.length > 0) return true;
        if (d.settings && Number(d.settings.lastModified || 0) > 0) return true;
        return false;
    }
    function defaultEmptyWalletData() {
        return E.normalize({
            entries: [],
            acc: ["🏦 Bank", "💵 Cash"],
            cat: ["🍔 Food", "🚌 Transport", "🛍️ Shopping", "🏠 Rent", "💡 Bills", "💊 Health", "🎉 Entertainment", "🎓 Education", "🧧 Donation"],
            curr: ["KRW", "MMK", "USD"],
            typ: [{name:"💸 Expense", val:"exp", beh:-1}, {name:"💰 Income", val:"inc", beh:1}, {name:"🔄 Transfer", val:"tra", beh:0}],
            budget: { start: '', end: '', limit: 500000, currency: 'KRW' },
            recurring: [],
            budgetHistory: [],
            bankEntries: [],
            fireData: {...defaultFireData},
            accountConfigs: {},
            logicalBuckets: [],
            creditCardConfigs: { statementBalance: 0, unbilledPurchases: 0, previousUnpaid: 0, minimumDue: 0, paymentDueDay: 15, billingCycleCloseDay: 30, autoPaySourceAcc: "🏦 Bank" },
            financialGoals: [],
            sinkingFunds: [],
            salaryPlan: { salaryDay: 25, netSalaryExpected: 0, currency: 'KRW', rules: [] },
            emergencyFundConfig: { targetMonths: 6, monthlyLivingTarget: 0, locked: true, tier3Word: 'CONFIRM' },
            savingsMigrationCompleted: false,
            settings: { deletedIds: {} }
        });
    }
    function getStateStorageKey() {
        return syncCtrl.getActiveStorageKey();
    }
    function formatSyncClock(dateObj) {
        const d = dateObj || new Date();
        return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    }
    function updateSyncStatusUI(statusOverride) {
        const mode = syncCtrl.getEntryMode();
        const isFull = mode === S.ENTRY_MODE_FULL && Boolean(S.getUserIdFromUser(user));
        const uid = S.getUserIdFromUser(user);
        const bannerEl = $('drive-sync-banner');
        const modeBadge = $('syncModeBadge');
        const detailEl = $('syncStatusDetail');
        const syncNowBtn = $('btnSyncNow');
        const connectBtn = $('btnConnectGmail');
        const legacyAutoRow = $('legacyAutoCloudRow');
        const legacyBackupBtn = $('btnManualDriveBackup');
        const legacyRestoreBtn = $('btnManualDriveRestore');
        const syncStatusEl = $('syncStatus');

        // Hide redundant manual Drive buttons & legacy auto-cloud form whenever Auto-Sync is active
        if (legacyAutoRow) legacyAutoRow.style.display = 'none';
        if (legacyBackupBtn) legacyBackupBtn.style.display = 'none';
        if (legacyRestoreBtn) legacyRestoreBtn.style.display = 'none';

        if (isFull) {
            if (modeBadge) modeBadge.textContent = '☁️ Google Drive Auto-Sync Active';
            if (syncNowBtn) {
                syncNowBtn.style.display = 'inline-flex';
                syncNowBtn.disabled = syncInProgress;
                syncNowBtn.textContent = syncInProgress ? 'Syncing…' : 'Sync Now';
            }
            if (connectBtn) connectBtn.style.display = 'none';

            const webNeedsDriveAuth = !isNativeAndroid() && !webDrive.hasValidTokenForUser(uid);
            if (bannerEl) {
                bannerEl.style.display = webNeedsDriveAuth ? 'flex' : 'none';
            }
            const detailText = statusOverride || (
                webNeedsDriveAuth
                    ? 'WebApp Drive Sync ဖွင့်ရန် Home ထိပ်ရှိ Enable Sync ခလုတ်ကို နှိပ်ပါ။'
                    : (lastSyncError
                        ? lastSyncError
                        : (lastSyncedLabel ? `Auto-Sync active · Last synced ${lastSyncedLabel}` : 'Automatic backup & two-way sync enabled'))
            );
            if (detailEl) detailEl.textContent = detailText;
            if (syncStatusEl) syncStatusEl.textContent = detailText;
        } else {
            if (bannerEl) bannerEl.style.display = 'none';
            if (modeBadge) modeBadge.textContent = '🔒 Local Device Vault Active';
            if (syncNowBtn) syncNowBtn.style.display = 'none';
            if (connectBtn) connectBtn.style.display = 'flex';
            const detailText = statusOverride || 'Offline Basic Mode · Saved in Local Device Vault (IndexedDB + Device Storage)';
            if (detailEl) detailEl.textContent = detailText;
            if (syncStatusEl) syncStatusEl.textContent = '';
        }
    }
    function updateProfileCardUI() {
        const isFull = syncCtrl.getEntryMode() === S.ENTRY_MODE_FULL && Boolean(S.getUserIdFromUser(user));
        if (isFull && user) {
            if ($('userName')) $('userName').innerText = user.name || 'User';
            if ($('userEmail')) $('userEmail').innerText = user.email || S.getUserIdFromUser(user);
            if ($('userPhoto')) {
                $('userPhoto').innerHTML = user.photo
                    ? `<img src="${esc(user.photo)}" style="width:100%; height:100%; border-radius:50%">`
                    : '👤';
            }
        } else {
            if ($('userName')) $('userName').innerText = 'Offline Basic Mode';
            if ($('userEmail')) $('userEmail').innerText = 'Local Device Vault Active';
            if ($('userPhoto')) $('userPhoto').innerHTML = '🔒';
        }
    }
    const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const money = (n, c) => E.round(n).toLocaleString() + ' ' + c;
    const number = n => E.round(n).toLocaleString();
    const amountHtml = (n,c,sign='') => `<span class="money-line">${sign}${number(n)}</span> <small class="money-unit">${esc(c)}</small>`;
    const help = (label,content) => `<details class="help-fold"><summary>${esc(label)} <span aria-hidden="true">⌄</span></summary>${content}</details>`;
    const empty = label => `<div class="empty-state">${esc(label)}</div>`;
    const option = (value, label, selected) => `<option value="${esc(value)}"${selected ? ' selected' : ''}>${esc(label)}</option>`;
    const button = (action, id, label, compact=false) => `<button type="button" class="data-btn"${compact?' style="width:32px;max-width:32px;flex:0 0 32px;padding:6px;margin:0;justify-content:center"':''} data-wallet-action="${action}" data-id="${esc(id)}">${esc(label)}</button>`;
    const text = (id, value) => { if ($(id)) $(id).textContent = value; };
    const base = {build: buildWalletData, apply: applyWalletData, init, update: updateUI, budget: calcBudget, cancel: cancelEdit, dropdowns: initDropdowns,
        stats: renderStats, yearly: renderYearlyStats, total: renderTotalView, history:renderBudgetHistory, coach: generateAICoachInsights, passiveSave: savePassiveSource, control: renderControlCenter};
    const knownKeys = ['entries','acc','cat','typ','budget','recurring','curr','budgetHistory','bankEntries','fireData','accountConfigs','logicalBuckets','creditCardConfigs','financialGoals','sinkingFunds','salaryPlan','emergencyFundConfig','savingsMigrationCompleted'];
    let meta = {}, selectedTool = 'accounts';
    let smsDraft = null;
    let lastCommittedSnapshot = null;
    function remember(d) { meta = Object.fromEntries(Object.entries(d).filter(([k]) => !knownKeys.includes(k))); }
    function applySyncedPreferencesToUI(d) {
        const prefs = d && d.settings && d.settings.preferences;
        if (!prefs || typeof prefs !== 'object') return;
        if (typeof prefs.darkMode === 'boolean') {
            document.body.classList.toggle('dark-mode', prefs.darkMode);
            if ($('darkModeToggle')) $('darkModeToggle').checked = prefs.darkMode;
            localStorage.setItem('darkMode', prefs.darkMode ? 'true' : 'false');
        }
        if (typeof prefs.mmkLedgerAccountId === 'string' && prefs.mmkLedgerAccountId) {
            localStorage.setItem('mmkLedgerAccountId', prefs.mmkLedgerAccountId);
            if ($('mmkAccount') && [...$('mmkAccount').options].some(o => o.value === prefs.mmkLedgerAccountId)) {
                $('mmkAccount').value = prefs.mmkLedgerAccountId;
            }
        }
        if (typeof prefs.lastAcc === 'string' && prefs.lastAcc) localStorage.setItem('lastAcc', prefs.lastAcc);
        if (typeof prefs.lastType === 'string' && prefs.lastType) localStorage.setItem('lastType', prefs.lastType);
        if (typeof prefs.lastCurr === 'string' && prefs.lastCurr) localStorage.setItem('lastCurr', prefs.lastCurr);
    }
    function savePreference(key, value) {
        if (!syncCtrl.canSaveCurrentState()) return;
        const d = buildWalletData();
        S.ensureSyncSettings(d);
        d.settings.preferences[key] = value;
        applyWalletData(d);
        saveState();
    }
    function recovery(reason) {
        const activeKey = getStateStorageKey();
        const recKey = S.getRecoveryBackupsKey(activeKey);
        const snapshot = buildWalletData();
        const copies = JSON.parse(localStorage.getItem(recKey) || localStorage.getItem('walletRecoveryBackups') || '[]');
        copies.unshift({at: new Date().toISOString(), reason, data: snapshot});
        const trimmed = JSON.stringify(copies.slice(0, 3));
        localStorage.setItem(recKey, trimmed);
        localStorage.setItem('walletRecoveryBackups', trimmed);
        if (reason === 'before-restore') {
            localStorage.setItem(S.getBeforeRestoreKey(activeKey), JSON.stringify(snapshot));
        }
    }
    buildWalletData = function () { return E.normalize({...meta, ...base.build()}); };
    applyWalletData = function (input) {
        const d = E.normalize(input);
        const arrays = ['recurring','budgetHistory','bankEntries','logicalBuckets','financialGoals','sinkingFunds'];
        arrays.forEach(k => { if (!d[k]) d[k] = []; });
        d.typ = d.typ || [{name:'Expense',val:'exp',beh:-1},{name:'Income',val:'inc',beh:1},{name:'Transfer',val:'tra',beh:0}];
        for (const t of [{name:'Expense',val:'exp',beh:-1},{name:'Income',val:'inc',beh:1},{name:'Transfer',val:'tra',beh:0}]) if (!d.typ.some(x => x.val === t.val)) d.typ.push(t);
        d.budget = d.budget || {start:'',end:'',limit:0,currency:'KRW'};
        d.fireData = {
            ...defaultFireData,
            ...(d.fireData || {}),
            exchangeRates: { ...((d.fireData && d.fireData.exchangeRates) || defaultFireData.exchangeRates) },
            categoryBuckets: { ...((d.fireData && d.fireData.categoryBuckets) || {}) },
            passiveIncomeSources: Array.isArray(d.fireData && d.fireData.passiveIncomeSources) ? d.fireData.passiveIncomeSources : [],
            projection: { ...defaultFireData.projection, ...((d.fireData && d.fireData.projection) || {}) }
        };
        d.accountConfigs = { ...(d.accountConfigs || {}) };
        // Assign every state global cleanly without merging stale defaults from an empty browser session
        entries = d.entries;
        accounts = d.acc;
        categories = d.cat;
        types = d.typ;
        budget = { ...d.budget };
        recurring = d.recurring;
        currencies = d.curr;
        budgetHistory = d.budgetHistory;
        bankEntries = d.bankEntries;
        fireData = d.fireData;
        accountConfigs = d.accountConfigs;
        logicalBuckets = d.logicalBuckets;
        creditCardConfigs = { ...(d.creditCardConfigs || {}) };
        financialGoals = d.financialGoals;
        sinkingFunds = d.sinkingFunds;
        salaryPlan = { ...(d.salaryPlan || {salaryDay:15,netSalaryExpected:0,currency:d.budget.currency,rules:[]}) };
        emergencyFundConfig = { ...(d.emergencyFundConfig || {targetMonths:6,monthlyLivingTarget:0,locked:true}) };
        savingsMigrationCompleted = Boolean(d.savingsMigrationCompleted);
        remember(d);
    };
    function autoBackupToCloudNow(stateObj) {
        if (syncCtrl.getEntryMode() !== S.ENTRY_MODE_FULL || !S.getUserIdFromUser(user)) return;
        if (!syncCtrl.canSaveCurrentState()) return;
        const capturedGen = syncCtrl.getAccountGeneration();
        const capturedKey = syncCtrl.getActiveStorageKey();
        const uid = S.getUserIdFromUser(user);
        const d = E.normalize(stateObj || buildWalletData());
        S.ensureSyncSettings(d);
        d.settings.lastBackupDate = new Date().toISOString();
        const json = JSON.stringify(d);
        const bridge = getNativeBridge();

        if (hasNativeCloudDrive()) {
            try {
                bridge.autoBackupToCloud(json);
            } catch (err) {
                window.onCloudResult(false, err && err.message ? err.message : 'Auto backup failed', null);
            }
            return;
        }
        if (isNativeAndroid()) return;

        if (!webDrive.hasValidTokenForUser(uid)) {
            updateSyncStatusUI();
            return;
        }
        updateSyncStatusUI('Backing up to Google Drive…');
        webDrive.uploadBackup(uid, json).then(() => {
            if (capturedGen !== syncCtrl.getAccountGeneration() || capturedKey !== syncCtrl.getActiveStorageKey()) return;
            window.onCloudResult(true, 'Auto Backup Success', null);
        }).catch(err => {
            if (capturedGen !== syncCtrl.getAccountGeneration() || capturedKey !== syncCtrl.getActiveStorageKey()) return;
            if (err && (err.status === 401 || err.code === 'DRIVE_AUTH_EXPIRED' || err.code === 'TOKEN_ACCOUNT_MISMATCH')) {
                lastSyncError = 'Google Drive session expired. Tap Enable Sync to reconnect.';
                updateSyncStatusUI(lastSyncError);
                return;
            }
            window.onCloudResult(false, err && err.message ? err.message : 'Drive upload failed', null);
        });
    }
    scheduleCloudSync = function () {
        if (syncCtrl.getEntryMode() !== S.ENTRY_MODE_FULL || !S.getUserIdFromUser(user)) return;
        syncCtrl.scheduleAutoCloudBackup(() => {
            autoBackupToCloudNow(buildWalletData());
        });
    };
    function saveState(options) {
        const opts = options || {};
        // Strict account-switch guard: never overwrite another account's storage with stale memory
        if (!syncCtrl.canSaveCurrentState()) {
            console.warn('Aborted saveState due to account scope mismatch', syncCtrl.getActiveStorageKey(), syncCtrl.getLoadedStorageKey());
            reloadForActiveAccount();
            return false;
        }
        const activeKey = getStateStorageKey();
        const d = buildWalletData();
        S.ensureSyncSettings(d);
        if (!opts.preserveTimestamp) {
            const now = Math.max(Date.now(), S.getEffectiveSyncTimestamp(d) + 1);
            S.stampChangedSections(lastCommittedSnapshot, d, now);
            d.settings.lastModified = now;
            d.settings.hasUserData = true;
        }
        const json = JSON.stringify(d);
        applyWalletData(d);
        lastCommittedSnapshot = JSON.parse(json);
        walletMirrorPaused = true;
        try {
            localStorage.setItem(activeKey, json);
            localStorage.setItem('walletDocument', json);
            localStorage.setItem('walletDocumentOwner', activeKey);
            knownKeys.forEach(k => { if (d[k] !== undefined) localStorage.setItem(k, JSON.stringify(d[k])); });
        } finally {
            walletMirrorPaused = false;
        }
        const bridge = getNativeBridge();
        try {
            if (bridge && typeof bridge.storeBackupCopy === 'function') {
                bridge.storeBackupCopy(json);
            }
            if (bridge && typeof bridge.saveWalletData === 'function') {
                const saved = bridge.saveWalletData(json);
                if (typeof saved === 'string' && saved && syncCtrl.canSaveCurrentState()) {
                    const canonical = E.normalize(repairWalletData(JSON.parse(saved)));
                    applyWalletData(canonical);
                    const canonicalJson = JSON.stringify(canonical);
                    lastCommittedSnapshot = JSON.parse(canonicalJson);
                    walletMirrorPaused = true;
                    try {
                        localStorage.setItem(activeKey, canonicalJson);
                        localStorage.setItem('walletDocument', canonicalJson);
                        localStorage.setItem('walletDocumentOwner', activeKey);
                    } finally {
                        walletMirrorPaused = false;
                    }
                    if (typeof bridge.storeBackupCopy === 'function') bridge.storeBackupCopy(canonicalJson);
                    vault.write(activeKey, canonicalJson, syncCtrl.getEntryMode());
                    if (syncCtrl.getEntryMode() === S.ENTRY_MODE_FULL && !opts.skipCloudUpload) {
                        scheduleCloudSync();
                    }
                    return true;
                }
            }
        } catch (e) {
            console.error('Native wallet save failed', e);
            showToast('သိမ်းဆည်းမရပါ: ' + e.message);
        }
        vault.write(activeKey, json, syncCtrl.getEntryMode());
        if (syncCtrl.getEntryMode() === S.ENTRY_MODE_FULL && !opts.skipCloudUpload) {
            scheduleCloudSync();
        }
        return true;
    }
    window.saveState = saveState;
    saveWalletMirror = function () {
        saveState();
    };
    persistWalletData = function (options) {
        return saveState(options);
    };
    syncNativeWalletData = function () {
        try {
            if (!syncCtrl.canSaveCurrentState()) return;
            const local = buildWalletData();
            const bridge = getNativeBridge();
            const raw = bridge && typeof bridge.getWalletData === 'function' ? bridge.getWalletData() : '';
            if (!raw) {
                saveState({ preserveTimestamp: true, skipCloudUpload: true });
                return;
            }
            const parsed = S.parseIncomingBackupJson(raw, obj => E.validate(repairWalletData(obj)));
            if (!parsed.ok) return;
            const merged = S.mergeSyncStates(local, repairWalletData(parsed.data), { normalize: E.normalize });
            const diff = S.diffSyncStates(local, parsed.data, merged);
            if (diff.localChanged) {
                applyWalletData(merged);
                saveState({ preserveTimestamp: true });
            } else {
                saveState({ preserveTimestamp: true, skipCloudUpload: true });
            }
        } catch (e) { showToast('စာရင်းချိတ်ဆက်မရပါ: ' + e.message); }
    };
    function commit(d) {
        const previous = buildWalletData();
        try { applyWalletData(d); persistWalletData(); initDropdowns(); updateUI(); }
        catch (e) { applyWalletData(previous); throw e; }
    }
    initBudgetDates = function () {
        // Populate display values WITHOUT triggering saveBudget() / lastModified mutations on empty devices!
        const n = new Date();
        const fallbackStart = getLocalDateString(new Date(n.getFullYear(), n.getMonth(), 1));
        const fallbackEnd = getLocalDateString(new Date(n.getFullYear(), n.getMonth() + 1, 0));
        if (!budget.start) budget.start = fallbackStart;
        if (!budget.end) budget.end = fallbackEnd;
        if ($('bgStart')) $('bgStart').value = budget.start;
        if ($('bgEnd')) $('bgEnd').value = budget.end;
        if ($('bgLimit')) $('bgLimit').value = budget.limit;
        if ($('bgCurrency')) $('bgCurrency').value = budget.currency;
        if ($('budgetScope')) $('budgetScope').value = budget.scope || 'all';
    };
    toggleDarkMode = function () {
        const isDark = document.body.classList.toggle('dark-mode');
        localStorage.setItem('darkMode', isDark ? 'true' : 'false');
        if ($('darkModeToggle')) $('darkModeToggle').checked = isDark;
        savePreference('darkMode', isDark);
    };
    function renderWithoutViewJump() {
        const savedYear = currentDate.getFullYear(), savedMonth = currentDate.getMonth(), savedDay = currentDate.getDate();
        applySyncedPreferencesToUI(buildWalletData());
        initDropdowns();
        initBudgetDates();
        refreshWealthInputs();
        currentDate = new Date(savedYear, savedMonth, savedDay);
        updateUI();
        renderLedger();
        renderControlCenter();
        if ($('recurringModal') && $('recurringModal').style.display === 'block') renderRecurringList();
        if ($('walletToolsModal') && $('walletToolsModal').style.display === 'flex') renderTools();
        updateProfileCardUI();
        updateSyncStatusUI();
    }
    function resolveInitialScope() {
        let parsedUser = null;
        try { parsedUser = JSON.parse(localStorage.getItem('googleUser')); } catch (_) { parsedUser = null; }
        if (parsedUser && S.getUserIdFromUser(parsedUser)) {
            user = parsedUser;
            localStorage.setItem('walletEntryMode', S.ENTRY_MODE_FULL);
            syncCtrl.switchAccountScope(S.ENTRY_MODE_FULL, user);
        } else {
            user = null;
            syncCtrl.switchAccountScope(S.ENTRY_MODE_BASIC, null);
        }
        const bridge = getNativeBridge();
        if (bridge && typeof bridge.setAccountScope === 'function') {
            bridge.setAccountScope(
                syncCtrl.getEntryMode(),
                S.getUserIdFromUser(user),
                user && user.email ? user.email : ''
            );
        }
        return syncCtrl.getActiveStorageKey();
    }
    function loadState() {
        const activeKey = getStateStorageKey();
        let loaded = null;
        const scopedRaw = localStorage.getItem(activeKey);
        if (scopedRaw) {
            const parsed = S.parseIncomingBackupJson(scopedRaw, obj => E.validate(repairWalletData(obj)));
            if (parsed.ok) loaded = repairWalletData(parsed.data);
        }
        if (!loaded) {
            const legacyOwner = localStorage.getItem('walletDocumentOwner');
            const legacyDoc = localStorage.getItem('walletDocument');
            if (legacyDoc && (!legacyOwner || legacyOwner === activeKey)) {
                const parsed = S.parseIncomingBackupJson(legacyDoc, obj => E.validate(repairWalletData(obj)));
                if (parsed.ok) loaded = repairWalletData(parsed.data);
            } else if (!legacyOwner && !scopedRaw) {
                const legacyCandidate = base.build();
                if (hasMeaningfulWalletData(legacyCandidate)) {
                    loaded = repairWalletData(legacyCandidate);
                    const copies = JSON.parse(localStorage.getItem('walletRecoveryBackups') || '[]');
                    if (loaded.entries && loaded.entries.length && !copies.length) {
                        localStorage.setItem('walletRecoveryBackups', JSON.stringify([{at:new Date().toISOString(),reason:'before-schema-2',data:loaded}]));
                    }
                }
            }
        }
        applyWalletData(loaded || defaultEmptyWalletData());
        lastCommittedSnapshot = JSON.parse(JSON.stringify(buildWalletData()));
        syncCtrl.setLoadedStorageKey(activeKey);
        return Boolean(loaded && hasMeaningfulWalletData(loaded));
    }
    function recoverMissingLocalRecords() {
        const activeKey = getStateStorageKey();
        if (!syncCtrl.canSaveCurrentState()) return false;
        let skipBeforeRestoreOnce = false;
        try {
            const flagKey = 'smartWalletProExplicitRestore:' + activeKey;
            if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem(flagKey)) {
                skipBeforeRestoreOnce = true;
                sessionStorage.removeItem(flagKey);
            }
        } catch (_) {}
        let recovered = false;
        const sources = [];

        if (!skipBeforeRestoreOnce) {
            const beforeRestoreRaw = localStorage.getItem(S.getBeforeRestoreKey(activeKey));
            if (beforeRestoreRaw) sources.push({ name: 'before-restore', raw: beforeRestoreRaw });
        }

        const bridge = getNativeBridge();
        if (bridge && typeof bridge.readLocalBackupCopy === 'function') {
            try {
                const nativeBackup = bridge.readLocalBackupCopy();
                if (nativeBackup) sources.push({ name: 'native-backup-copy', raw: nativeBackup });
            } catch (_) {}
        }
        if (bridge && typeof bridge.getWalletData === 'function') {
            try {
                const legacyOwner = localStorage.getItem('walletDocumentOwner');
                if (!legacyOwner || legacyOwner === activeKey) {
                    const nativeWallet = bridge.getWalletData();
                    if (nativeWallet) sources.push({ name: 'native-wallet', raw: nativeWallet });
                }
            } catch (_) {}
        }

        for (const src of sources) {
            const parsed = S.parseIncomingBackupJson(src.raw, obj => E.validate(repairWalletData(obj)));
            if (!parsed.ok) continue;
            const current = buildWalletData();
            const incoming = repairWalletData(parsed.data);
            const merged = S.mergeSyncStates(current, incoming, { normalize: E.normalize });
            const diff = S.diffSyncStates(current, incoming, merged);
            if (diff.localChanged) {
                applyWalletData(merged);
                recovered = true;
            }
        }
        return recovered;
    }
    window.recoverMissingLocalRecords = recoverMissingLocalRecords;

    async function recoverFromLocalVaultIfNeeded() {
        vault.requestPersistenceOnce();
        const activeKey = getStateStorageKey();
        const capturedGen = syncCtrl.getAccountGeneration();
        let recovered = false;
        try {
            const record = await vault.read(activeKey);
            if (capturedGen !== syncCtrl.getAccountGeneration() || activeKey !== getStateStorageKey()) return false;
            if (record && typeof record.json === 'string' && record.json.trim()) {
                const parsed = S.parseIncomingBackupJson(record.json, obj => E.validate(repairWalletData(obj)));
                if (parsed.ok) {
                    const current = buildWalletData();
                    const incoming = repairWalletData(parsed.data);
                    const merged = S.mergeSyncStates(current, incoming, { normalize: E.normalize });
                    const diff = S.diffSyncStates(current, incoming, merged);
                    if (diff.localChanged) {
                        applyWalletData(merged);
                        saveState({ preserveTimestamp: true, skipCloudUpload: syncCtrl.getEntryMode() !== S.ENTRY_MODE_FULL });
                        renderWithoutViewJump();
                        recovered = true;
                        // Auto-enter Basic mode if chooser was showing and LocalDeviceVault recovered Basic data
                        if (syncCtrl.getEntryMode() === S.ENTRY_MODE_BASIC && $('loginOverlay') && $('loginOverlay').style.display !== 'none' && hasMeaningfulWalletData(merged)) {
                            localStorage.setItem('walletEntryMode', S.ENTRY_MODE_BASIC);
                            $('loginOverlay').style.display = 'none';
                            updateProfileCardUI();
                            updateSyncStatusUI();
                        }
                    }
                }
            }
        } catch (err) {
            console.warn('LocalDeviceVault recovery error', err);
        }
        if (capturedGen === syncCtrl.getAccountGeneration() && syncCtrl.canSaveCurrentState()) {
            vault.scheduleStartupMirror(activeKey, () => JSON.stringify(buildWalletData()), syncCtrl.getEntryMode());
        }
        return recovered;
    }
    window.recoverFromLocalVaultIfNeeded = recoverFromLocalVaultIfNeeded;

    function autoSyncFromCloud(force = false) {
        if (syncCtrl.getEntryMode() !== S.ENTRY_MODE_FULL || !S.getUserIdFromUser(user)) return;
        if (!syncCtrl.canSaveCurrentState()) return;
        if (!syncCtrl.shouldRunThrottledSync(Boolean(force))) return;

        const reqGen = syncCtrl.getAccountGeneration();
        const reqKey = syncCtrl.getActiveStorageKey();
        const uid = S.getUserIdFromUser(user);
        const bridge = getNativeBridge();

        if (hasNativeCloudDrive()) {
            syncInProgress = true;
            lastSyncError = '';
            pendingNativeSyncMeta = { generation: reqGen, storageKey: reqKey };
            updateSyncStatusUI('Syncing with Google Drive…');
            try {
                bridge.autoSyncFromCloud();
            } catch (err) {
                syncInProgress = false;
                pendingNativeSyncMeta = null;
                lastSyncError = err && err.message ? err.message : 'Sync failed';
                updateSyncStatusUI(lastSyncError);
            }
            return;
        }
        if (isNativeAndroid()) return;

        if (!webDrive.hasValidTokenForUser(uid)) {
            updateSyncStatusUI();
            return;
        }

        syncInProgress = true;
        lastSyncError = '';
        updateSyncStatusUI('Syncing with Google Drive…');
        webDrive.downloadIfExists(uid).then(cloudJson => {
            window.onAutoCloudSyncResult(true, cloudJson, { generation: reqGen, storageKey: reqKey });
        }).catch(err => {
            syncInProgress = false;
            if (reqGen !== syncCtrl.getAccountGeneration() || reqKey !== syncCtrl.getActiveStorageKey()) return;
            if (err && (err.status === 401 || err.code === 'DRIVE_AUTH_EXPIRED' || err.code === 'TOKEN_ACCOUNT_MISMATCH')) {
                lastSyncError = 'Google Drive authorization expired (401). Please tap Enable Sync to reconnect.';
                updateSyncStatusUI(lastSyncError);
                return;
            }
            if (err && (err.status === 403 || err.code === 'DRIVE_FORBIDDEN')) {
                lastSyncError = 'Google Drive permission error (403). No backup file was created.';
                updateSyncStatusUI(lastSyncError);
                showToast(lastSyncError);
                return;
            }
            lastSyncError = err && err.message ? err.message : 'Cloud sync failed';
            updateSyncStatusUI(lastSyncError);
        });
    }
    window.autoSyncFromCloud = autoSyncFromCloud;

    window.onAutoCloudSyncResult = function (success, cloudJsonOrNull, metaInfo) {
        syncInProgress = false;
        const metaObj = metaInfo || pendingNativeSyncMeta || {};
        pendingNativeSyncMeta = null;
        const result = syncCtrl.applyAutoSyncPayload({
            success: Boolean(success),
            rawCloudJson: cloudJsonOrNull,
            requestGeneration: metaObj.generation,
            expectedStorageKey: metaObj.storageKey,
            getLocalState: () => buildWalletData(),
            validateIncoming: obj => E.validate(repairWalletData(obj)),
            normalizeMerged: obj => E.normalize(repairWalletData(obj)),
            applyAndRenderState: (merged) => {
                applyWalletData(merged);
                lastCommittedSnapshot = JSON.parse(JSON.stringify(buildWalletData()));
                renderWithoutViewJump();
            },
            persistMergedState: () => {
                saveState({ skipCloudUpload: true, preserveTimestamp: true });
            },
            rollbackState: (previousSnapshot, err) => {
                console.error('Rolled back after cloud sync render error:', err);
                applyWalletData(previousSnapshot);
                lastCommittedSnapshot = JSON.parse(JSON.stringify(buildWalletData()));
                try { renderWithoutViewJump(); } catch (_) {}
                lastSyncError = 'Sync rollback: ' + (err && err.message ? err.message : 'Render failed');
                updateSyncStatusUI(lastSyncError);
            },
            uploadMergedState: (merged) => {
                autoBackupToCloudNow(merged);
            },
            syncTimestampOnly: (syncedTs) => {
                const d = buildWalletData();
                S.ensureSyncSettings(d);
                d.settings.lastModified = Math.max(S.getEffectiveSyncTimestamp(d), syncedTs);
                applyWalletData(d);
                saveState({ skipCloudUpload: true, preserveTimestamp: true });
            }
        });

        if (result.status === 'ignored_stale_generation' || result.status === 'ignored_account_mismatch' || result.status === 'ignored_unloaded_scope') {
            return result;
        }
        if (result.status === 'invalid_cloud_json') {
            lastSyncError = 'Ignored invalid/corrupt cloud backup; local data untouched.';
            updateSyncStatusUI(lastSyncError);
            return result;
        }
        if (result.status === 'sync_failed') {
            lastSyncError = 'Could not reach Google Drive. Local data safe.';
            updateSyncStatusUI(lastSyncError);
            return result;
        }
        if (result.status === 'rolled_back_on_error') {
            return result;
        }
        lastSyncError = '';
        lastSyncedLabel = formatSyncClock(new Date());
        if ($('drive-sync-banner')) $('drive-sync-banner').style.display = 'none';
        updateSyncStatusUI();
        return result;
    };

    window.onCloudResult = function (success, message) {
        if (success) {
            lastSyncError = '';
            lastSyncedLabel = formatSyncClock(new Date());
            const d = buildWalletData();
            S.ensureSyncSettings(d);
            d.settings.lastBackupDate = new Date().toISOString();
            applyWalletData(d);
            saveState({ skipCloudUpload: true, preserveTimestamp: true });
            if ($('drive-sync-banner')) $('drive-sync-banner').style.display = 'none';
            updateSyncStatusUI();
        } else {
            lastSyncError = message || 'Auto backup failed';
            updateSyncStatusUI(lastSyncError);
        }
    };

    window.triggerManualSyncNow = function () {
        if (syncCtrl.getEntryMode() !== S.ENTRY_MODE_FULL || !S.getUserIdFromUser(user)) {
            showToast('Sign in with Gmail to sync with Google Drive');
            return;
        }
        const uid = S.getUserIdFromUser(user);
        if (!isNativeAndroid() && !webDrive.hasValidTokenForUser(uid)) {
            window.enableWebDriveSync();
            return;
        }
        autoSyncFromCloud(true);
    };

    window.enableWebDriveSync = async function () {
        if (!user || !S.getUserIdFromUser(user)) {
            triggerLogin();
            return;
        }
        const uid = S.getUserIdFromUser(user);
        const btn = $('btnEnableDriveSync');
        if (btn) { btn.disabled = true; btn.textContent = 'Connecting…'; }
        try {
            await webDrive.authorizeDriveForUser(uid, user.email || '');
            lastSyncError = '';
            if ($('drive-sync-banner')) $('drive-sync-banner').style.display = 'none';
            updateSyncStatusUI('Drive connected. Syncing…');
            autoSyncFromCloud(true);
        } catch (err) {
            lastSyncError = err && err.message ? err.message : 'Drive authorization failed';
            updateSyncStatusUI(lastSyncError);
            showToast(lastSyncError);
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = 'Enable Sync / Sync ဖွင့်မည်'; }
        }
    };

    window.continueInBasicMode = function () {
        syncCtrl.cancelPendingCloudUpload();
        vault.cancelPendingWrites();
        webDrive.clearToken();
        user = null;
        localStorage.removeItem('googleUser');
        localStorage.setItem('walletEntryMode', S.ENTRY_MODE_BASIC);
        if ($('loginOverlay')) $('loginOverlay').style.display = 'none';
        init();
        showToast('Offline Basic Mode (Local Device Vault Active)');
    };

    window.connectGmailFromBasic = function () {
        if ($('dataModal')) $('dataModal').style.display = 'none';
        triggerLogin();
    };

    function handleEntryFlow(hasSavedLocalData, recoveredRecords) {
        const isFull = syncCtrl.getEntryMode() === S.ENTRY_MODE_FULL && Boolean(S.getUserIdFromUser(user));
        const storedMode = localStorage.getItem('walletEntryMode');
        updateProfileCardUI();
        updateSyncStatusUI();

        if (isFull) {
            if ($('loginOverlay')) $('loginOverlay').style.display = 'none';
            if (recoveredRecords) {
                scheduleCloudSync();
            }
            autoSyncFromCloud(true);
            return;
        }

        // Returning Basic-mode user (explicit mode OR already has saved local data) enters directly
        if (storedMode === S.ENTRY_MODE_BASIC || hasSavedLocalData || recoveredRecords) {
            localStorage.setItem('walletEntryMode', S.ENTRY_MODE_BASIC);
            if ($('loginOverlay')) $('loginOverlay').style.display = 'none';
            return;
        }

        // Brand-new user with no saved local data sees the chooser (Google Sign-In + Offline Basic)
        if ($('loginOverlay')) $('loginOverlay').style.display = 'flex';
        if ($('googleLoginBtn')) $('googleLoginBtn').style.display = 'flex';
        if ($('basicModeBtn')) $('basicModeBtn').style.display = 'flex';
        if ($('loginStatusText')) $('loginStatusText').style.display = 'none';
    }

    function bindVisibilitySyncListeners() {
        if (visibilityListenersBound) return;
        visibilityListenersBound = true;
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
                autoSyncFromCloud(false);
            }
        });
        window.addEventListener('focus', () => {
            autoSyncFromCloud(false);
        });
    }

    function reloadForActiveAccount() {
        syncCtrl.cancelPendingCloudUpload();
        vault.cancelPendingWrites();
        init();
    }

    // Override auth/login/logout flows to support both Android Native & WebApp GIS + strict account isolation
    triggerLogin = async function () {
        isAutoLoginCheck = false;
        if ($('loginError')) $('loginError').innerText = '';
        if (isNativeAndroid()) {
            const bridge = getNativeBridge();
            if ($('googleLoginBtn')) $('googleLoginBtn').style.display = 'none';
            if ($('loginStatusMsg')) $('loginStatusMsg').innerText = 'Connecting to Google...';
            if ($('loginStatusText')) $('loginStatusText').style.display = 'block';
            if (bridge && typeof bridge.googleLogin === 'function') bridge.googleLogin();
            return;
        }
        // WebApp Google Identity Services Sign-In (minimal profile scopes first)
        if ($('googleLoginBtn')) $('googleLoginBtn').style.display = 'none';
        if ($('loginStatusMsg')) $('loginStatusMsg').innerText = 'Signing in with Google...';
        if ($('loginStatusText')) $('loginStatusText').style.display = 'block';
        try {
            const profile = await webDrive.signInWithGoogleProfile();
            onLoginSuccess(profile);
        } catch (err) {
            onLoginError(err && err.message ? err.message : 'Google Sign-In failed');
        }
    };

    onLoginSuccess = function (u) {
        try {
            isAutoLoginCheck = false;
            const parsed = typeof u === 'string' ? JSON.parse(u) : u;
            const uid = S.getUserIdFromUser(parsed);
            if (!uid) throw new Error('Verified user ID missing');
            const prevKey = getStateStorageKey();
            const wasBasic = syncCtrl.getEntryMode() === S.ENTRY_MODE_BASIC;
            const basicSnapshot = wasBasic && syncCtrl.canSaveCurrentState() && hasMeaningfulWalletData(buildWalletData())
                ? buildWalletData()
                : null;

            syncCtrl.cancelPendingCloudUpload();
            vault.cancelPendingWrites();
            if (webDrive.getValidTokenForUser(uid) === null) {
                webDrive.clearToken();
            }

            user = parsed;
            localStorage.setItem('googleUser', JSON.stringify(user));
            localStorage.setItem('walletEntryMode', S.ENTRY_MODE_FULL);
            if ($('loginOverlay')) $('loginOverlay').style.display = 'none';

            // Switch scope & load user's isolated state; if upgrading from Basic mode with local data, merge non-destructively
            const switched = syncCtrl.switchAccountScope(S.ENTRY_MODE_FULL, user);
            const bridge = getNativeBridge();
            if (bridge && typeof bridge.setAccountScope === 'function') {
                bridge.setAccountScope(S.ENTRY_MODE_FULL, uid, user.email || '');
            }
            if (prevKey !== switched.storageKey) {
                loadState();
                recoverMissingLocalRecords();
                if (basicSnapshot) {
                    const merged = S.mergeSyncStates(buildWalletData(), basicSnapshot, { normalize: E.normalize });
                    applyWalletData(merged);
                    saveState({ preserveTimestamp: true });
                }
            }
            init();
            showToast('Login Success!');
        } catch (e) {
            onLoginError('Data Parse Error: ' + e.message);
        }
    };

    triggerLogout = async function () {
        const isFull = syncCtrl.getEntryMode() === S.ENTRY_MODE_FULL && Boolean(S.getUserIdFromUser(user));
        const title = isFull ? 'အကောင့်ထွက်ရန်' : 'Sign In / Switch Mode';
        const msg = isFull
            ? 'Google အကောင့်မှ ထွက်မှာ သေချာပါသလား? (ဤအကောင့်၏ ဒေတာများကို အကောင့်အလိုက် သီးခြား သိမ်းထားမည်)'
            : 'Google အကောင့် ချိတ်ဆက်ရန် သို့မဟုတ် ပြန်ရွေးရန် ဝင်ရောက်မျက်နှာပြင်သို့ သွားမည်လား?';
        const yes = await showCustomConfirm(title, msg, '🚪');
        if (!yes) return;

        syncCtrl.cancelPendingCloudUpload();
        vault.cancelPendingWrites();
        webDrive.clearToken();
        user = null;
        localStorage.removeItem('googleUser');
        localStorage.removeItem('walletEntryMode');
        localStorage.removeItem('walletDocument');
        localStorage.removeItem('walletDocumentOwner');
        knownKeys.forEach(k => localStorage.removeItem(k));

        syncCtrl.switchAccountScope(S.ENTRY_MODE_BASIC, null);
        const bridge = getNativeBridge();
        if (bridge && typeof bridge.setAccountScope === 'function') {
            bridge.setAccountScope(S.ENTRY_MODE_BASIC, '', '');
        }
        if (bridge && typeof bridge.googleLogout === 'function') {
            bridge.googleLogout();
        } else {
            location.reload();
        }
    };

    onNativeWalletChanged = function () {
        if (!syncCtrl.canSaveCurrentState()) return;
        syncNativeWalletData();
        renderWithoutViewJump();
        markImportedSmsSeen();
    };

    const baseOpenDataMenu = openDataMenu;
    openDataMenu = function () {
        baseOpenDataMenu();
        updateProfileCardUI();
        updateSyncStatusUI();
    };

    // Exact Startup Execution Order:
    // 1) resolveInitialScope -> 2) loadState() -> 3) recoverMissingLocalRecords()
    // -> 4) migration/recomputation -> 5) render() -> 6) handleEntryFlow() -> 7) recoverFromLocalVaultIfNeeded()
    init = function () {
        try {
            bindVisibilitySyncListeners();
            resolveInitialScope();
            const hasSavedLocalData = loadState();
            const recoveredRecords = recoverMissingLocalRecords();

            // Migration / recomputation & initial persistence (only after recovery has read backup files!)
            const normalized = buildWalletData();
            applyWalletData(normalized);
            if (recoveredRecords || hasSavedLocalData) {
                saveState({ preserveTimestamp: true, skipCloudUpload: true });
            }

            // Render UI
            applySyncedPreferencesToUI(buildWalletData());
            initDropdowns();
            initBudgetDates();
            syncMonthPicker();
            if ($('inputDate')) $('inputDate').valueAsDate = new Date();
            if (localStorage.getItem('darkMode') === 'true') {
                document.body.classList.add('dark-mode');
                if ($('darkModeToggle')) $('darkModeToggle').checked = true;
            }
            if ($('pinToggle')) $('pinToggle').checked = pinEnabled;
            if ($('autoCloudToggle')) $('autoCloudToggle').checked = true;
            if (pinEnabled && savedPin) {
                if ($('pinOverlay')) $('pinOverlay').style.display = 'flex';
            } else {
                if ($('pinOverlay')) $('pinOverlay').style.display = 'none';
                markImportedSmsSeen();
            }
            refreshWealthInputs();
            if (syncCtrl.getEntryMode() === S.ENTRY_MODE_FULL || hasSavedLocalData || recoveredRecords || localStorage.getItem('walletEntryMode') === S.ENTRY_MODE_BASIC) {
                checkRecurring();
            }
            checkAndRunZeroGuessMigration();
            updateUI();
            renderLedger();
            renderControlCenter();

            // Handle Entry Flow (triggers autoSyncFromCloud for Full mode, enters directly for Basic mode)
            handleEntryFlow(hasSavedLocalData, recoveredRecords);

            // Async IndexedDB LocalDeviceVault self-healing recovery + deferred startup mirror
            recoverFromLocalVaultIfNeeded();
        } catch (e) {
            showToast('စာရင်းမဖွင့်နိုင်ပါ။ Recovery ကို စစ်ပါ: ' + e.message);
            console.error(e);
        }
    };
    getAccountBalances = () => E.balances(buildWalletData());
    getPhysicalSavingsBalance = function () {
        const d = buildWalletData(), bal = E.balances(d);
        return d.accountRegistry.filter(a => ['savings','emergency','sinking'].includes(a.role) && a.currency === budget.currency).reduce((s,a) => s + ((bal[a.name] || {})[budget.currency] || 0), 0);
    };
    calcSafeToSpend = () => E.safeToSpend(buildWalletData());
    calcCreditCardObligation = () => E.safeToSpend(buildWalletData()).ccDue;
    checkAndRunZeroGuessMigration = function () { /* Account/bucket links require a visible user choice. */ };
    getBudgetSpent = () => E.budgetBreakdown(buildWalletData()).spent;
    getCategoryBucket = cat => E.categoryBucket(cat,fireData.categoryBuckets || {});
    function reportingEntries(data) {
        return data.flatMap(e => E.transfer(e) && E.legs(e).fee > 0 ? [e, {id:e.id, date:e.date, account:e.account, accountId:e.accountId, currency:E.legs(e).fromCurrency, amount:E.legs(e).fee, beh:-1, typeVal:'exp', category:'Transfer fee', bucket:'needs'}] : [e]);
    }
    function reporting(fn, filterCurrency) {
        const saved = entries;
        entries = reportingEntries(entries).filter(e => !filterCurrency || e.currency === filterCurrency);
        try { return fn(); } finally { entries = saved; }
    }
    renderStats = function (type) {
        const groups = new Map();
        for (const e of reportingEntries(getFilteredData()).filter(e=>e.currency===budget.currency&&(type==='expense'?e.beh===-1:e.beh===1))) {
            const key=e.category||'General'; groups.set(key,(groups.get(key)||0)+e.amount);
        }
        const values=[...groups].sort((a,b)=>b[1]-a[1]),total=values.reduce((s,r)=>s+r[1],0);
        let angle=0;
        const gradient=values.map(([name,n],i)=>{const end=angle+n/(total||1)*360,s=colors[i%colors.length]+' '+angle+'deg '+end+'deg';angle=end;return s;}).join(',');
        $('cssChart').style.background=total?'conic-gradient('+gradient+')':'var(--border)';
        $('chartTotal').innerHTML=`<span class="chart-caption">${type==='expense'?'စုစုပေါင်း ထွက်ငွေ':'စုစုပေါင်း ဝင်ငွေ'}</span><strong class="chart-total-number">${number(total)}</strong><span class="chart-currency">${esc(budget.currency)}</span>`;
        $('chartLegend').innerHTML='';
        $('statsList').innerHTML=values.map(([name,n],i)=>`<div class="stat-row" style="--stat-color:${colors[i%colors.length]}"><span class="stat-percent">${Math.round(n/(total||1)*100)}%</span><div><div class="stat-name">${esc(name)}</div><div class="stat-track"><span style="width:${n/(total||1)*100}%"></span></div></div><div class="stat-amount">${amountHtml(n,budget.currency)}</div></div>`).join('')||empty('ဤလအတွက် စာရင်းမရှိသေးပါ');
    };
    renderYearlyStats = () => reporting(() => base.yearly());
    renderBudgetHistory=function(){const saved=budgetHistory;budgetHistory=budgetHistory.filter(h=>h.currency===budget.currency);try{base.history();const label=document.createElement('small');label.className='field-hint';label.textContent=budget.currency+' · ဘတ်ဂျက်မှတ်တမ်း';$('budgetHistoryList').prepend(label);}finally{budgetHistory=saved;}};
    renderTotalView = data => {$('totalSummary').innerHTML=summaryHtml(data)||empty('စာရင်းမရှိသေးပါ');};
    getFilteredData=function(){const month=currentDate.getFullYear()+'-'+String(currentDate.getMonth()+1).padStart(2,'0');return entries.filter(e=>e.date.startsWith(month));};
    generateAICoachInsights = flag => reporting(() => base.coach(flag));
    function totalsText(data, field) {
        const t = E.totals(data);
        return Object.entries(t).map(([c,v]) => money(v[field], c)).join(' / ') || '0';
    }
    renderQuickSummary = function (data) {
        const totals=Object.entries(E.totals(data));
        for(const [id,field] of [['quickIncome','income'],['quickExpense','expense'],['quickNet','net']]) {
            $(id).innerHTML=totals.map(([c,v])=>amountHtml(field==='net'?v.income-v.expense:v[field],c)).join('')||amountHtml(0,budget.currency);
        }
    };
    renderMonthly = function () {
        const months = [...new Set(entries.map(e=>e.date.slice(0,7)))].sort().reverse();
        $('monthlyList').innerHTML = months.map(m => `<div class="section-container"><b>${m}</b>${summaryHtml(entries.filter(e=>e.date.startsWith(m)))}</div>`).join('');
    };
    function summaryHtml(data) {
        return Object.entries(E.totals(data)).map(([c,v]) => `<div class="summary-tile"><small class="summary-currency">${esc(c)}</small><div class="summary-values"><span class="text-inc">+${number(v.income)}</span><span class="text-exp">−${number(v.expense)}</span></div>${v.transfer||v.fees?`<div class="summary-extra">${v.transfer?'လွှဲငွေ '+number(v.transfer):''}${v.transfer&&v.fees?' · ':''}${v.fees?'ဝန်ဆောင်ခ '+number(v.fees):''}</div>`:''}</div>`).join('');
    }
    function entryDescription(e) {
        const l = E.legs(e);
        if (E.transfer(e)) return `${e.account} → ${e.toAccount} · ${money(l.from,l.fromCurrency)} → ${money(l.to,l.toCurrency)}${l.fee ? ' · ဝန်ဆောင်ခ ' + money(l.fee,l.fromCurrency) : ''}`;
        return `${e.account} · ${money(e.typeVal === 'adj' ? e.adjustmentSignedAmount : e.amount,e.currency)}`;
    }
    renderDaily = function (data) {
        const dates = [...new Set(data.map(e=>e.date))].sort().reverse();
        $('dailyList').innerHTML = dates.map(date => {
            const list = data.filter(e=>e.date===date);
            const day=new Date(date+'T12:00:00'),label=day.getDate()+' '+day.toLocaleDateString('en',{weekday:'short'});
            const totals=Object.entries(E.totals(list)).map(([c,v])=>`<span><span class="text-inc">+${number(v.income)}</span> <span class="text-exp">−${number(v.expense)}</span> ${esc(c)}</span>`).join('');
            return `<div class="daily-group"><div class="daily-head"><b>${esc(label)}</b><div class="daily-totals">${totals}</div></div>${list.map(e=>{
                const transfer=E.transfer(e),legs=E.legs(e),adjustment=e.typeVal==='adj',signed=adjustment?e.adjustmentSignedAmount:e.amount;
                const color=transfer?'':signed<0||e.beh===-1?'text-exp':e.beh===1||adjustment?'text-inc':'';
                const sign=transfer?'↗ ':signed<0?'−':e.beh===-1?'−':e.beh===1||adjustment?'+':'';
                const title=e.category&&e.category!=='General'?e.category:e.merchant||e.category||'General';
                const subtitle=transfer?e.account+' → '+e.toAccount:e.account+(e.merchant&&e.merchant!==title?' · '+e.merchant:'');
                return `<div class="daily-item"><button type="button" class="entry-open" data-wallet-action="edit" data-id="${esc(e.id)}" aria-label="${esc(title+' · '+entryDescription(e))}"><span class="entry-copy"><span class="entry-title">${esc(title)}</span><span class="entry-subtitle">${esc(subtitle)}${transfer&&legs.fee?'<br>ဝန်ဆောင်ခ '+esc(money(legs.fee,legs.fromCurrency)):''}</span></span><span class="entry-amount ${color}">${amountHtml(transfer?legs.from:Math.abs(signed),e.currency,sign)}${transfer&&legs.toCurrency!==legs.fromCurrency?'<span class="entry-received">→ '+esc(money(legs.to,legs.toCurrency))+'</span>':''}</span></button><button type="button" class="entry-delete" data-wallet-action="delete" data-id="${esc(e.id)}" aria-label="${esc(title+' ဖျက်ရန်')}">×</button></div>`;
            }).join('')}</div>`;
        }).join('') || empty('ဤလအတွက် စာရင်းမရှိသေးပါ');
    };
    renderCalendar = function (data) {
        const y=currentDate.getFullYear(),m=currentDate.getMonth(),g=$('calendarGrid');
        g.innerHTML = ['SUN','MON','TUE','WED','THU','FRI','SAT'].map(x=>`<div class="cal-header-cell">${x}</div>`).join('');
        for(let i=0;i<new Date(y,m,1).getDay();i++) g.innerHTML += '<div class="cal-cell"></div>';
        for(let n=1;n<=new Date(y,m+1,0).getDate();n++) {
            const date=E.localDate(new Date(y,m,n));
            const sums=Object.entries(E.totals(data.filter(e=>e.date===date))).map(([c,v])=>`<div style="font-size:8px;overflow-wrap:anywhere">${c}<br><span class="text-inc">+${v.income.toLocaleString()}</span><br><span class="text-exp">−${v.expense.toLocaleString()}</span></div>`).join('');
            g.innerHTML += `<div class="cal-cell"><b>${n}</b>${sums}</div>`;
        }
    };
    renderAccounts = function () {
        const d = buildWalletData(), bal = E.balances(d);
        const archived=d.accountRegistry.filter(a=>a.archived),active=d.accountRegistry.filter(a=>!a.archived);
        const row=a=>`<button type="button" class="account-row" data-wallet-action="account" data-id="${esc(a.id)}" aria-label="${esc(a.name+' ပြင်ဆင်ရန်')}"><span class="account-icon" aria-hidden="true"><svg viewBox="0 0 24 24">${a.role==='credit_card'?'<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18M7 15h3"/>':a.role==='emergency'?'<path d="M12 3l8 3v5c0 5-8 10-8 10S4 16 4 11V6zM9 12h6M12 9v6"/>':'<path d="M3 9l9-6 9 6H3zM5 11v7m7-7v7m7-7v7M3 21h18"/>'}</svg></span><span class="account-name">${esc(a.name)}</span><span class="account-balance">${(Object.entries(bal[a.name]||{}).length?Object.entries(bal[a.name]):[[a.currency,0]]).map(([c,n])=>`<span class="${n<0?'text-exp':n>0?'text-inc':''}">${amountHtml(n,c)}</span>`).join('')}</span></button>`;
        $('accList').innerHTML=`<div class="wallet-toolbar">${button('tools','accounts','စီမံရန်')}${button('tools','plan','လစာ / ပန်းတိုင်')}</div><div class="account-group">${active.map(row).join('')||empty('အကောင့်အသစ် ထည့်ပါ')}</div>${archived.length?`<details class="wallet-fold" id="archivedAccounts"><summary>အကောင့်ဟောင်းများ <span class="fold-count">${archived.length} ခု ⌄</span></summary><div class="account-group">${archived.map(row).join('')}</div></details>`:''}`;
        renderLogicalBucketsList();
    };
    calcBudget = function () {
        const b = E.budgetBreakdown(buildWalletData()), days = E.budgetDays(budget);
        text('bgSpent',money(b.spent,budget.currency));text('bgRemainingText',money(budget.limit-b.spent,budget.currency));
        const p=budget.limit>0?Math.min(100,Math.max(0,b.spent/budget.limit*100)):0;
        $('bgProgress').style.width=p+'%';$('bgProgress').style.background=p<60?'#22c55e':p<85?'#f59e0b':'#ef4444';
        text('bgDaysLeftText', days.days + ' ရက်');
        text('bgDailyAvailable', money(days.state === 'active' ? Math.max(0,Math.floor((budget.limit-b.spent)/days.days)) : 0,budget.currency));
        if (days.state !== 'active') text('bgDailySubtext', days.state === 'future' ? 'ဘတ်ဂျက် မစသေးပါ' : 'ဘတ်ဂျက်ကာလ ပြီးဆုံးပါပြီ');
        else text('bgDailySubtext',budget.limit>b.spent?`ကျန် ${days.days} ရက်အတွက် တစ်ရက်စာ ပမာဏ`:'ဘတ်ဂျက် ပြည့်သွားပါပြီ');
        text('budgetPeriodLabel',budget.start&&budget.end?budget.start.slice(5).replace('-','/')+' – '+budget.end.slice(5).replace('-','/'):'ကာလ မသတ်မှတ်ရသေး');
        $('walletBudgetBreakdown').innerHTML='<div class="budget-breakdown-grid">'+[['နေထိုင်စရိတ်',b.living],['စုငွေ',b.savings],['မတွက်သော ထွက်ငွေ',b.excluded],['အကောင့်လွှဲ',b.transfers],['ကတ်ကြွေးဆပ်',b.cardPayments],['ဝန်ဆောင်ခ',b.fees]].map(([label,n])=>`<span>${label}</span><b>${esc(money(n,budget.currency))}</b>`).join('')+'</div>';
        if ($('budgetScope')) $('budgetScope').value = budget.scope || 'all';
        if(typeof Android!=='undefined'&&Android.updateSmartNotificationData){const c=budget.currency,month=E.localDate().slice(0,7),all=E.totals(entries)[c]||{income:0,expense:0},current=E.totals(entries.filter(e=>e.date.startsWith(month)))[c]||{income:0,expense:0};Android.updateSmartNotificationData(JSON.stringify({budgetEnd:budget.end,monthlyIncome:current.income,monthlyExpense:current.expense,totalIncome:all.income,totalExpense:all.expense,currency:c}));}
    };
    saveBudget = function () {
        try {
            const next={start:$('bgStart').value,end:$('bgEnd').value,limit:Number($('bgLimit').value),currency:$('bgCurrency').value,scope:$('budgetScope').value};
            const d=buildWalletData(); d.budget=next; E.validate(d); commit(d);
        } catch(e) { showToast(e.message); }
    };
    archiveBudget = async function () {
        try {
            const d=buildWalletData(), b={...budget}, snap=E.snapshot(d,b);
            if (!E.dateValid(b.start) || !E.dateValid(b.end)) throw new Error('ဘတ်ဂျက်ရက်စွဲ မှန်ကန်စွာ ဖြည့်ပါ');
            if (!await showCustomConfirm('လချုပ်သိမ်းရန်', `${b.start} → ${b.end}\n${money(snap.breakdown.spent,b.currency)}\nလက်ရှိစည်းမျဉ်းနှင့် တွက်ထားသော snapshot ကို သိမ်းမည်။`, '📊')) return;
            d.budgetHistory.push({id:E.uid(),...b,spent:snap.breakdown.spent,snapshot:snap});
            d.budget=E.advanceBudget(b);
            commit(d); initBudgetDates();
        } catch(e) { showToast(e.message); }
    };
    saveHistoryEdit = async function () {
        try {
            const d=buildWalletData(),h=d.budgetHistory.find(x=>String(x.id)===$('editHistId').value);
            if (!h) return;
            const next={...h,start:$('editHistStart').value,end:$('editHistEnd').value,limit:Number($('editHistLimit').value)};
            if(!E.dateValid(next.start)||!E.dateValid(next.end)||next.start>next.end||!Number.isFinite(next.limit)||next.limit<0) throw new Error('ကာလ/ပမာဏ မမှန်ပါ');
            const snap=E.snapshot(d,next);
            if (!await showCustomConfirm('လချုပ် ပြန်တွက်ရန်', `အရင် ${money(h.spent,h.currency)} → အသစ် ${money(snap.breakdown.spent,h.currency)}\nအရင် snapshot ကို မှတ်တမ်းတွင် သိမ်းထားမည်။`, '📊')) return;
            d.ledgerAudit.push({id:E.uid(),action:'budget-recalculate',at:new Date().toISOString(),original:E.clone(h)});
            Object.assign(h,next,{spent:snap.breakdown.spent,snapshot:snap}); commit(d); $('historyEditModal').style.display='none'; renderBudgetHistory();
        } catch(e) { showToast(e.message); }
    };
    window.refreshTransferFields = function () {
        const d=buildWalletData(),from=d.accountRegistry.find(a=>a.name===$('inputAccount').value),to=d.accountRegistry.find(a=>a.name===$('inputToAccount').value);
        if (from) $('inputCurrency').value=from.currency;
        $('transferToCurrency').innerHTML=currencies.map(c=>option(c,c,to&&to.currency===c)).join('');
        $('transferGoalBucket').innerHTML=option('','ပန်းတိုင်မသတ်မှတ်')+(d.logicalBuckets||[]).filter(b=>to&&b.physicalAccountId===to.id).map(b=>option(b.id,b.name,false)).join('');
        $('transferFromBucket').innerHTML=option('','မခွဲဝေရသေးသော ငွေမှ')+(d.logicalBuckets||[]).filter(b=>from&&b.physicalAccountId===from.id).map(b=>option(b.id,b.name,false)).join('');
    };
    toggleTransferUI = function () {
        const t=types.find(t=>t.val===$('inputType').value),isTransfer=t&&t.beh===0;
        $('toAccountRow').style.display=isTransfer?'block':'none'; $('transferFields').style.display=isTransfer?'block':'none';
        $('budgetBucketRow').style.display=t&&t.beh===-1?'block':'none'; text('lblFromAcc',isTransfer?'မူလအကောင့် (From)':'အကောင့်');
        refreshTransferFields();
    };
    initDropdowns = function () { base.dropdowns(); refreshTransferFields(); };
    saveEntry = function () {
        try {
            const d=buildWalletData(),t=types.find(t=>t.val===$('inputType').value),old=entries.find(e=>e.id===editId);
            const previousSpent=E.budgetBreakdown(d).spent,previousBalances=E.balances(d);
            if (!t) throw new Error('အမျိုးအစား ရွေးပါ');
            const raw={...old,id:editId||E.uid(),date:$('inputDate').value,account:$('inputAccount').value,accountId:undefined,toAccountId:undefined,category:$('inputCategory').value.trim()||'General',merchant:$('inputMerchant').value.trim(),note:$('inputNote').value.trim(),amount:Number($('inputAmount').value),currency:$('inputCurrency').value,typeVal:t.val,beh:t.beh,toAccount:t.beh===0?$('inputToAccount').value:null,bucket:t.beh===0?'exclude':$('inputBudgetBucket').value};
            for(const k of ['fromAmount','fromCurrency','toAmount','toCurrency','fee','goalBucketId','fromBucketId','adjustmentSignedAmount']) delete raw[k];
            if(t.beh===0) {
                raw.typeVal='tra'; raw.fromAmount=raw.amount; raw.fromCurrency=raw.currency; raw.toCurrency=$('transferToCurrency').value;
                raw.toAmount=$('transferToAmount').value ? Number($('transferToAmount').value) : (raw.currency===raw.toCurrency ? raw.amount : NaN);
                raw.fee=Number($('transferFee').value); if($('transferGoalBucket').value) raw.goalBucketId=$('transferGoalBucket').value;
                if($('transferFromBucket').value) raw.fromBucketId=$('transferFromBucket').value;
            }
            const e=E.createEntry(d,raw);
            S.clearRecordDeleted(d, e.id);
            if(old) { d.entries[d.entries.findIndex(x=>x.id===old.id)]=e; d.ledgerAudit.push({id:E.uid(),action:'edit-entry',at:new Date().toISOString(),original:old,replacementId:e.id}); }
            else d.entries.push(e);
            applyAllocation(d,old,-1); applyAllocation(d,e,1);
            E.validateAllocations(d,[e.accountId,e.toAccountId,old&&old.accountId,old&&old.toAccountId]);
            if(smsDraft) { const s=d.smsInbox.find(s=>s.id===smsDraft); if(s){s.status='accepted';s.entryId=e.id;s.reviewedAt=Date.now();} }
            commit(d); smsDraft=null; cancelEdit(); showToast('စာရင်း သိမ်းဆည်းပြီးပါပြီ');
            checkAndShowAlerts(previousSpent,previousBalances);
            localStorage.setItem('lastAcc',e.account); localStorage.setItem('lastType',e.typeVal); localStorage.setItem('lastCurr',e.currency);
        } catch(e) { showToast(e.message); }
    };
    function applyAllocation(d,e,direction) {
        if (!e || !E.transfer(e)) return;
        const l=E.legs(e);
        for(const [id,n] of [[e.goalBucketId,l.to],[e.fromBucketId,-l.from]]) {
            if(!id) continue;
            const b=d.logicalBuckets.find(b=>b.id===id);
            if(b) { b.balance=E.round(b.balance+n*direction); if(b.balance<0) throw new Error('ရန်ပုံငွေ လက်ကျန် မလုံလောက်ပါ'); }
        }
    }
    startEdit = function (id) {
        const e=entries.find(e=>String(e.id)===String(id)); if(!e)return;
        if(e.typeVal==='adj')return showToast('လက်ကျန်ညှိမှတ်တမ်းကို အကောင့်စီမံမှုမှ စစ်ဆေးပါ');
        smsDraft=null; $('entrySection').style.display='block'; editId=e.id;
        $('editBadge').style.display='block'; text('btnMainSave','Update'); text('entryTitle','စာရင်းပြင်ဆင်ရန်');
        $('inputType').value=e.typeVal; $('inputDate').value=e.date; $('inputAccount').value=e.account;
        $('inputToAccount').value=e.toAccount||''; $('inputCategory').value=e.category||''; $('inputMerchant').value=e.merchant||''; $('inputNote').value=e.note||'';
        $('inputAmount').value=E.transfer(e)?E.legs(e).from:e.amount; toggleTransferUI(); $('inputCurrency').value=e.currency;
        $('entryOptional').open=!!(e.merchant||e.note);
        if(E.transfer(e)){const l=E.legs(e);$('transferToCurrency').value=l.toCurrency;$('transferToAmount').value=l.to;$('transferFee').value=l.fee;$('transferGoalBucket').value=e.goalBucketId||'';$('transferFromBucket').value=e.fromBucketId||'';}
        setBudgetBucket(e.bucket||getCategoryBucket(e.category||'')); $('entrySection').scrollIntoView({behavior:'smooth'});
    };
    cancelEdit = function () { base.cancel(); smsDraft=null; $('inputMerchant').value='';$('inputNote').value='';$('transferFee').value='0';$('transferToAmount').value='';$('entryOptional').open=false; };
    delEntry = async function (id) {
        if(!await showCustomConfirm('စာရင်းဖျက်ရန်','အကောင့်နှစ်ဖက်လက်ကျန်နှင့် ပန်းတိုင်ထည့်ငွေကိုပါ ပြန်ညှိမည်။','🗑️'))return;
        try { const d=buildWalletData(),e=d.entries.find(e=>String(e.id)===String(id)); if(!e)return;
            applyAllocation(d,e,-1);d.entries=d.entries.filter(x=>x!==e);E.validateAllocations(d,[e.accountId,e.toAccountId]);d.deletedEntryIds.push(String(e.id));S.markRecordDeleted(d,String(e.id),Date.now());d.ledgerAudit.push({id:E.uid(),action:'delete-entry',at:new Date().toISOString(),original:e});commit(d);
        } catch(e){showToast(e.message);}
    };
    deleteHistory = async function (id) {
        if(!await showCustomConfirm('ဖျက်ရန်','ဤမှတ်တမ်းကို ဖျက်ရန် သေချာပါသလား?','🗑️'))return;
        try { const d=buildWalletData(); d.budgetHistory=d.budgetHistory.filter(h=>String(h.id)!==String(id)); S.markRecordDeleted(d,String(id),Date.now()); commit(d); renderBudgetHistory(); showToast('Deleted'); }
        catch(e){showToast(e.message);}
    };
    delRecurring = function (id) {
        try { const d=buildWalletData(); d.recurring=d.recurring.filter(r=>String(r.id)!==String(id)); S.markRecordDeleted(d,String(id),Date.now()); commit(d); renderRecurringList(); }
        catch(e){showToast(e.message);}
    };
    delPassiveSource = async function (id) {
        if(!await showCustomConfirm('ဖျက်ရန်','ဤဝင်ငွေလမ်းကြောင်းကို ဖျက်ရန် သေချာပါသလား?','🗑️'))return;
        try { const d=buildWalletData(); d.fireData.passiveIncomeSources=(d.fireData.passiveIncomeSources||[]).filter(s=>String(s.id)!==String(id)); S.markRecordDeleted(d,String(id),Date.now()); commit(d); calcFIRE(); showToast('ဖျက်ပြီးပါပြီ'); }
        catch(e){showToast(e.message);}
    };
    manageList = async function (k,action) {
        if(k==='acc'){openWalletTools('accounts');return;}
        const d=buildWalletData(),key=k==='cat'?'cat':k==='curr'?'curr':'typ';
        const selected=$(k==='cat'?'inputCategory':k==='curr'?'inputCurrency':'inputType').value;
        if(action==='add') {
            const name=prompt('အမည်အသစ်');if(!name||!name.trim())return;
            if(key==='typ')return showToast('ဝင်ငွေ၊ အသုံးစရိတ်၊ လွှဲငွေ စည်းမျဉ်းများကို အသုံးပြုပါ');
            const n=key==='curr'?name.trim().toUpperCase():name.trim();
            if(key==='curr'&&!/^[A-Z]{3,8}$/.test(n))return showToast('ငွေကြေး code မမှန်ပါ');
            if(!d[key].includes(n))d[key].push(n);
            S.clearRecordDeleted(d, key + ':' + n);
        } else {
            if(key==='typ')return showToast('ဝင်/ထွက်/လွှဲ အမျိုးအစားများကို ဖျက်မရပါ');
            if(d.entries.some(e=>e[key==='cat'?'category':'currency']===selected||e.toCurrency===selected))return showToast('စာရင်းသုံးနေသော အမည်ကို ဖျက်မရပါ');
            d[key]=d[key].filter(x=>x!==selected);
            if(selected) S.markRecordDeleted(d, key + ':' + selected, Date.now());
        }
        try {commit(d);}catch(e){showToast(e.message);}
    };
    async function restorePreview(input) {
        try {
            const d=E.normalize(repairWalletData(input)),b=E.balances(d);
            const totals=Object.entries(b).flatMap(([a,cs])=>Object.entries(cs).map(([c,n])=>a+': '+money(n,c))).join('\n');
            if(!await showCustomConfirm('Backup ပြန်ထည့်ရန်',`${d.entries.length} စာရင်း၊ ${d.accountRegistry.length} အကောင့်\n${totals}\nရှိပြီးသားစာရင်းကို အစားထိုးမည်။ အရင်စာရင်းကို Recovery တွင် သိမ်းထားမည်။`,'📥'))return;
            recovery('before-restore');
            const activeKey = getStateStorageKey();
            try { if (typeof sessionStorage !== 'undefined') sessionStorage.setItem('smartWalletProExplicitRestore:' + activeKey, String(Date.now())); } catch (_) {}
            const json = JSON.stringify(d);
            if (typeof Android !== 'undefined' && Android.replaceWalletData) Android.replaceWalletData(json);
            commit(d);
            await vault.writeImmediate(activeKey, JSON.stringify(buildWalletData()), syncCtrl.getEntryMode());
            location.reload();
        }catch(e){showToast('Restore မပြုလုပ်ပါ: '+e.message);}
    }
    importData = function (input) {const file=input.files[0];if(!file)return;if(file.size>20*1024*1024)return showToast('Backup ဖိုင် အရွယ်အစား 20 MB ထက်ကြီးနေပါသည်');const r=new FileReader();r.onload=()=>{try{restorePreview(JSON.parse(r.result));}catch(e){showToast('Backup JSON မမှန်ပါ');}};r.readAsText(file,'UTF-8');input.value='';};
    onRestoreSuccess = function (json) {isAutoRestoreCheck=false;try{restorePreview(typeof json==='string'?JSON.parse(json):json);}catch(e){showToast('Cloud backup မမှန်ပါ');}};
    backupToDrive = function(){const json=JSON.stringify(buildWalletData());if(typeof Android!=='undefined'&&Android.shareBackupToDrive)Android.shareBackupToDrive(json);};

    // Review tools use DOM actions rather than injecting account names into JavaScript attributes.
    const modal=document.createElement('div');modal.id='walletToolsModal';modal.className='modal';
    modal.innerHTML='<div class="modal-content"><div class="tool-header"><h3>ငွေစာရင်း စီမံရန်</h3><button type="button" class="tool-close" data-wallet-action="close" aria-label="ပိတ်ရန်">×</button></div><div id="walletToolNav"></div><div id="walletToolBody"></div></div>';
    document.body.appendChild(modal);
    const toolsButton=document.createElement('button');toolsButton.className='data-btn';toolsButton.textContent='အကောင့်နှင့် စာရင်း စီမံရန်';toolsButton.onclick=()=>openWalletTools('accounts');$('settingsTabContentGeneral').prepend(toolsButton);
    const breakdown=document.createElement('div');breakdown.id='walletBudgetBreakdown';$('budgetDetails').appendChild(breakdown);
    const scope=document.createElement('select');scope.id='budgetScope';scope.setAttribute('aria-label','Budget scope');scope.innerHTML=option('all','ဘတ်ဂျက်: Exclude မပါသော ထွက်ငွေအားလုံး')+option('living','ဘတ်ဂျက်: နေထိုင်စရိတ် (စုငွေ မပါ)');scope.onchange=()=>saveBudget();breakdown.before(scope);
    $('inputAccount').addEventListener('change',refreshTransferFields);
    $('inputAmount').addEventListener('input',()=>{if($('inputCurrency').value===$('transferToCurrency').value)$('transferToAmount').value=$('inputAmount').value;});
    const banner=document.createElement('button');banner.id='walletReviewBanner';banner.className='data-btn';banner.onclick=()=>openWalletTools('sms');document.querySelector('.budget-hero').before(banner);
    window.openWalletTools=function(tab='accounts') {
        selectedTool=tab;$('dataModal').style.display='none';modal.style.display='flex';
        $('walletToolNav').innerHTML=[['accounts','အကောင့်'],['plan','လစာ/ပန်းတိုင်'],['buckets','ရန်ပုံငွေ'],['pairs','လွှဲမှုညှိရန်'],['sms','SMS'],['recovery','Recovery']].map(([id,label])=>button('tools',id,label)).join('');
        $('walletToolNav').querySelectorAll('button').forEach(b=>{b.classList.toggle('active',b.dataset.id===tab);b.setAttribute('aria-pressed',String(b.dataset.id===tab));});
        renderTools();
    };
    function smsReviewHtml(d,s) {
        const matches=d.entries.filter(e=>e.date===s.dateStr&&(E.transfer(e)?((E.legs(e).fromCurrency===s.currency&&E.legs(e).from===s.amount)||(E.legs(e).toCurrency===s.currency&&E.legs(e).to===s.amount)):(e.currency===s.currency&&e.amount===s.amount)));
        return `<div class="section-container"><b>${esc(s.dateStr)} · ${money(s.amount,s.currency)}</b><p>${esc(s.bankName)} · ${esc(s.note)}</p><pre style="font-size:11px;white-space:pre-wrap">${esc(s.raw)}</pre>${matches.length?'<p>ပမာဏတူသော ရှိပြီးသားစာရင်းများ — တကယ်ထပ်နေမှ ချိတ်ပါ။</p>':''}${matches.map(e=>`<small>${esc(entryDescription(e))}</small><button class="data-btn" data-wallet-action="sms-attach" data-id="${esc(s.id)}" data-to="${esc(e.id)}">ဤစာရင်းနှင့် ချိတ်ရန် (ငွေ ထပ်မတွက်)</button>`).join('')}${button('sms',s.id,'စာရင်းအသစ်အဖြစ် စစ်ဆေးပြီး ထည့်ရန်')}${button('sms-ignore',s.id,'ဤ SMS ကို မထည့်ရန်')}</div>`;
    }
    function renderTools() {
        const d=buildWalletData(),body=$('walletToolBody');
        if(selectedTool==='plan'){
            const safe=E.safeToSpend(d),plan=E.salary(d),month=E.localDate().slice(0,7);
            body.innerHTML=`<h4>အသုံးပြုရန် လက်ကျန် ${money(safe.safeToSpend,safe.currency)}</h4><p style="font-size:12px;line-height:1.9">နေ့စဉ်သုံးအကောင့် ${money(safe.operatingCash,safe.currency)} − ကတ်ကြွေး ${money(safe.ccDue,safe.currency)} − ပုံသေစရိတ် ${money(safe.fixedBills,safe.currency)} − ပန်းတိုင်လိုသေးငွေ ${money(safe.goalsDue,safe.currency)} − အရေးပေါ်ဖယ်ငွေ ${money(safe.efDue,safe.currency)}။ စုငွေ၊ အရေးပေါ်ငွေနှင့် သတ်မှတ်ရန်ပုံငွေအကောင့်များကို နေ့စဉ်သုံးငွေထဲ မထည့်ထားပါ။</p><h4>လစာခွဲဝေမှု</h4><p>လစာ ${money(d.salaryPlan.netSalaryExpected||0,d.salaryPlan.currency||safe.currency)} · ခွဲဝေမှု ${money(plan.total,d.salaryPlan.currency||safe.currency)}</p><p style="color:var(--danger)">${esc(plan.errors.join(' · '))}</p>${button('plan-salary','','လစာခွဲဝေမှု ပြင်ရန်')}${button('plan-settle','','ကတ်ကြွေးဆပ်မှု မှတ်တမ်းတင်ရန်')}${d.logicalBuckets.some(b=>b.purpose==='emergency')?button('plan-emergency','','အရေးပေါ်ရန်ပုံငွေ ထုတ်ယူရန်'):''}<h4>ပန်းတိုင်များ</h4>${button('plan-newgoal','','+ ပန်းတိုင်အသစ်')}${d.financialGoals.map(g=>{const b=d.logicalBuckets.find(b=>b.id===g.bucketId),funded=E.funded(d,g.bucketId,month,g.currency);return `<div class="section-container"><b>${esc(g.name)}</b><p>${money(b?b.balance:0,g.currency)} / ${money(g.target,g.currency)}</p><p>ယခုလ ထည့်ပြီး ${money(Math.max(0,funded),g.currency)} · လိုသေး ${money(Math.max(0,g.monthlyContribution-funded),g.currency)}</p>${button('fund-goal',g.bucketId,'ဤပန်းတိုင်သို့ လွှဲရန်')}${button('plan-editgoal',g.id,'ပန်းတိုင်ပြင်ရန်')}</div>`;}).join('')}`;
        }
        if(selectedTool==='accounts') {
            const usages = new Map(d.accountRegistry.map(a => [a.id, E.accountUsage(d, a.id)]));
            const unusedIds = d.accountRegistry.filter(a => usages.get(a.id).total === 0).map(a => a.id);
            const cleanableCount = unusedIds.length >= d.accountRegistry.length ? Math.max(0, unusedIds.length - 1) : unusedIds.length;
            body.innerHTML=`<p>အမည်ပြောင်းသော်လည်း account ID နှင့် စာရင်းအဟောင်းများ ဆက်လက်ချိတ်ဆက်ထားမည်။ စာရင်းမရှိသော မလိုအပ်သည့်အကောင့်များကို တိုက်ရိုက်ဖျက်နိုင်ပြီး၊ စာရင်းရှိပြီးသားအကောင့်များကို Archived ပိတ်ထားနိုင်သည်။</p>${button('account','','+ အကောင့်အသစ်')}${cleanableCount>0?`<button type="button" class="data-btn text-exp" data-wallet-action="accounts-clean-unused" data-id="">🧹 စာရင်းမရှိသော အကောင့်အလွတ် (${cleanableCount} ခု) အကုန်ဖျက်ရန်</button>`:''}${d.accountRegistry.map(a=>{const u=usages.get(a.id);const canDel=u.total===0&&d.accountRegistry.length>1;return `<div style="border-top:1px solid var(--border);padding:10px 0"><b>${esc(a.name)}</b><small> · ${esc(a.role)} · ${a.currency} · ${u.entries} စာရင်း${a.archived?' · Archived':''}</small><div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px"><button type="button" class="data-btn" style="flex:1;margin:0;justify-content:center" data-wallet-action="account" data-id="${esc(a.id)}">ပြင်ဆင် / လက်ကျန်ညှိ</button>${canDel?`<button type="button" class="data-btn text-exp" style="flex:0 0 auto;width:auto;margin:0;padding:8px 12px" data-wallet-action="account-delete" data-id="${esc(a.id)}">🗑️ ဖျက်ရန်</button>`:(!a.archived&&u.entries>0?`<button type="button" class="data-btn" style="flex:0 0 auto;width:auto;margin:0;padding:8px 12px" data-wallet-action="account-archive" data-id="${esc(a.id)}">📦 ပိတ်ထားရန်</button>`:'')}</div></div>`;}).join('')}`;
        }
        if(selectedTool==='buckets') body.innerHTML=`<p>အမည်အဟောင်းကို မှန်ကန်သော ငွေစုအကောင့်နှင့် ချိတ်ပါ။ ဤလုပ်ဆောင်မှုက ငွေလွှဲခြင်း မဟုတ်ပါ။</p>${(d.logicalBuckets||[]).map(b=>`<div style="border-top:1px solid var(--border);padding:10px 0"><b>${esc(b.name)}</b><p>${esc(b.physicalAcc||'မချိတ်ရသေး')} · ${b.balance.toLocaleString()}</p><select id="link_${esc(b.id)}">${option('','ငွေစုအကောင့် ရွေးပါ')}${d.accountRegistry.filter(a=>!a.archived&&['savings','emergency','sinking'].includes(a.role)).map(a=>option(a.id,a.name+' ('+a.currency+')',b.physicalAccountId===a.id)).join('')}</select>${button('link',b.id,'ချိတ်ဆက်မှု Preview')}</div>`).join('') || '<p>ရန်ပုံငွေမရှိသေးပါ။</p>'}`;
        if(selectedTool==='pairs') body.innerHTML=`<p>နေ့၊ ပမာဏ၊ ငွေကြေးတူသော ထွက်ငွေနှင့် ဝင်ငွေ ဖြစ်နိုင်ခြေများသာ ဖြစ်သည်။ မိမိပိုင်အကောင့်နှစ်ဖက်လွှဲမှု ဖြစ်ကြောင်း စစ်ပြီးမှ ပေါင်းပါ။ လက်ကျန်မပြောင်းဘဲ ဝင်ငွေ/အသုံးစရိတ် ထပ်တွက်မှုကို ဖယ်မည်။</p>${E.duplicateCandidates(d).map(p=>`<div class="section-container"><b>${p.date} · ${money(p.amount,p.currency)}</b><p>${esc(p.from)} → ${esc(p.to)}</p><button class="data-btn" data-wallet-action="pair" data-id="${esc(p.fromId)}" data-to="${esc(p.toId)}">လွှဲမှုအဖြစ် ပေါင်းရန် Preview</button></div>`).join('') || '<p>တွဲစစ်ရန် စာရင်း မတွေ့ပါ။</p>'}`;
        if(selectedTool==='sms') body.innerHTML=`<p>အလိုအလျောက် မသွင်းနိုင်သော SMS များကို ဤနေရာတွင် စစ်ဆေးပါ။</p><button class="data-btn" type="button" onclick="WalletSms.open()">SMS အော်တိုနှင့် မှတ်တမ်း</button>${d.smsInbox.filter(s=>s.status==='pending').map(s=>smsReviewHtml(d,s)).join('') || '<p>စစ်ဆေးရန် SMS မရှိပါ။</p>'}`;
        if(selectedTool==='recovery') {
            const copies=JSON.parse(localStorage.getItem('walletRecoveryBackups')||'[]');
            body.innerHTML=`<p>မူရင်းစစ်ဆေးခြင်းနှင့် Restore မတိုင်မီ သိမ်းထားသော ပြန်လည်ရယူနိုင်သည့် စာရင်းများ။</p>${copies.map((r,i)=>`<div>${esc(r.at)} · ${esc(r.reason)}${button('recover',i,'ပြန်ထည့်ရန် Preview')}</div>`).join('') || '<p>Recovery စာရင်း မရှိသေးပါ။</p>'}<p>လက်ရှိပြင်ဆင်မှတ်တမ်း ${d.ledgerAudit.length} ခု။ မူရင်းစာရင်းများကို JSON backup နှင့်အတူ သိမ်းထားသည်။</p>`;
        }
        // Keep explanations available without filling the first screen with instructions.
        body.querySelectorAll(':scope > h4').forEach(h=>h.className='tool-section-title');
        if(selectedTool==='plan') {
            const safe=E.safeToSpend(d),first=body.querySelector('h4');
            const card=document.createElement('div');card.className='tool-balance';
            card.innerHTML=`<small>အသုံးပြုရန် လက်ကျန်</small><strong>${amountHtml(safe.safeToSpend,safe.currency)}</strong>`;
            if(first)first.replaceWith(card);
        }
        body.querySelectorAll(':scope > p').forEach(p=>{
            if(p.textContent.length<100)return;
            const fold=document.createElement('details');fold.className='help-fold';
            const summary=document.createElement('summary');summary.textContent='အသေးစိတ် ⌄';
            p.before(fold);fold.append(summary,p);
        });
    }
    function accountForm(id) {
        const d=buildWalletData(),a=d.accountRegistry.find(a=>a.id===id);
        const usage=a?E.accountUsage(d,a.id):null;
        const deleteBlock=a?(usage.total===0&&d.accountRegistry.length>1
            ? `<hr><button type="button" class="data-btn text-exp" style="justify-content:center" data-wallet-action="account-delete" data-id="${esc(a.id)}">🗑️ ဤအကောင့်ကို ဖျက်ရန်</button>`
            : `<hr><small class="field-hint">${usage.entries>0?`ဤအကောင့်တွင် စာရင်း ${usage.entries} ခု ရှိနေသဖြင့် လက်ကျန်မပျက်အောင် အထက်ပါ Archived ကို အမှန်ခြစ်ပြီး ပိတ်ထားနိုင်ပါသည်။`:'အနည်းဆုံး အကောင့် ၁ ခု ချန်ထားရပါမည်။'}</small>`):'';
        $('walletToolBody').innerHTML=`<h4>${a?'အကောင့်ပြင်ဆင်ရန်':'အကောင့်အသစ်'}</h4><label>အမည်</label><input id="walletAccountName" value="${esc(a?a.name:'')}"><label>အကောင့်အမျိုးအစား</label><select id="walletAccountRole">${[['operating','နေ့စဉ်သုံး ဘဏ်'],['cash','လက်ငင်းငွေ'],['savings','စုငွေ'],['emergency','အရေးပေါ်ငွေ'],['sinking','သတ်မှတ်ရန်ပုံငွေ'],['credit_card','အကြွေးဝယ်ကတ်']].map(([v,n])=>option(v,n,a&&a.role===v)).join('')}</select><label>ငွေကြေး</label><select id="walletAccountCurrency">${currencies.map(c=>option(c,c,a&&a.currency===c)).join('')}</select><label><input id="walletAccountArchived" type="checkbox" ${a&&a.archived?'checked':''}> ပိတ်ထားသောအကောင့် (Archived)</label>${button('account-save',id,'သိမ်းဆည်းရန်')}${a?`<hr><p>ဘဏ်/ကတ် statement နှင့် ညှိရန်။ ကတ်ကြွေးကို အနုတ်ပမာဏဖြင့် ဖြည့်ပါ။ ယင်းညှိမှုကို ဝင်ငွေ/အသုံးစရိတ် မတွက်ပါ။</p><label>Statement လက်ကျန် (${a.currency})</label><input type="number" step="any" id="statementActual"><label>Statement ရက်စွဲ</label><input type="date" id="statementDate" value="${E.localDate()}">${button('statement',id,'အရင်/အပြီး Preview')}`:''}${deleteBlock}`;
    }
    document.addEventListener('click',async event=> {
        const el=event.target.closest('[data-wallet-action]');if(!el)return;
        const action=el.dataset.walletAction,id=el.dataset.id;
        try {
            if(action==='tools')return openWalletTools(id);
            if(action==='close'){modal.style.display='none';return;}
            if(action==='edit')return startEdit(id);
            if(action==='delete')return delEntry(id);
            if(action==='account'){modal.style.display='flex';return accountForm(id);}
            if(action==='plan-salary'){modal.style.display='none';return openSalaryPlannerModal();}
            if(action==='plan-newgoal'||action==='plan-editgoal'){modal.style.display='none';return openGoalManageModal(id?Number(id):undefined);}
            if(action==='plan-settle'){modal.style.display='none';return openCreditCardSettlementModal();}
            if(action==='plan-emergency'){modal.style.display='none';return openEmergencyWithdrawWizard();}
            if(action==='account-save') {
                let d=buildWalletData(),a=d.accountRegistry.find(a=>a.id===id);const name=$('walletAccountName').value.trim();
                if(!name)throw new Error('အကောင့်အမည် ဖြည့်ပါ');
                if(a){d=E.renameAccount(d,id,name);a=d.accountRegistry.find(a=>a.id===id);if(a.currency!==$('walletAccountCurrency').value&&d.entries.some(e=>e.accountId===id||e.toAccountId===id))throw new Error('စာရင်းရှိပြီးသားအကောင့်၏ ငွေကြေးကို ပြောင်းမရပါ။ အကောင့်အသစ် ဖွင့်ပါ');}
                else {if(d.accountRegistry.some(a=>a.name===name))throw new Error('အကောင့်အမည် ထပ်နေပါသည်');a={id:'acc_'+E.uid(),name};d.accountRegistry.push(a);}
                a.role=$('walletAccountRole').value;a.currency=$('walletAccountCurrency').value;a.archived=$('walletAccountArchived').checked;a.updatedAt=Date.now();
                S.clearRecordDeleted(d, a.id);
                S.clearRecordDeleted(d, 'acc:' + a.name);
                commit(d);openWalletTools('accounts');
            }
            if(action==='account-delete') {
                const d=buildWalletData(),a=d.accountRegistry.find(x=>x.id===id);if(!a)return;
                const usage=E.accountUsage(d,id);
                if(usage.total>0){E.deleteAccount(d,id);return;}
                if(!await showCustomConfirm('အကောင့်ဖျက်ရန်',`"${a.name}" အကောင့်ကို အပြီးဖျက်မှာ သေချာပါသလား? (ဖုန်းနှင့် WebApp နှစ်ဖက်လုံးမှ ပျောက်သွားပါမည်)`,'🗑️'))return;
                commit(E.deleteAccount(d,id));
                showToast('အကောင့်ကို ဖျက်ပြီးပါပြီ');
                openWalletTools('accounts');
            }
            if(action==='account-archive') {
                const d=buildWalletData(),a=d.accountRegistry.find(x=>x.id===id);if(!a)return;
                if(!await showCustomConfirm('အကောင့်ပိတ်ထားရန်',`"${a.name}" ကို ပိတ်ထားသောအကောင့် (Archived) အဖြစ် ပြောင်းမည်။ စာရင်းအဟောင်းနှင့် လက်ကျန်များ မပျက်ပါ။`,'📦'))return;
                a.archived=true;a.updatedAt=Date.now();
                commit(d);showToast('အကောင့်ကို ပိတ်ထားပြီးပါပြီ');
                openWalletTools('accounts');
            }
            if(action==='accounts-clean-unused') {
                let d=buildWalletData();
                let targets=d.accountRegistry.filter(a=>E.accountUsage(d,a.id).total===0);
                if(targets.length>=d.accountRegistry.length) targets=targets.slice(1);
                if(!targets.length)return showToast('ဖျက်နိုင်သော အကောင့်အလွတ် မရှိပါ');
                const names=targets.map(a=>'• '+a.name).join('\n');
                if(!await showCustomConfirm('အကောင့်အလွတ်များ အကုန်ဖျက်ရန်',`စာရင်းမရှိသော အောက်ပါအကောင့် ${targets.length} ခုကို အပြီးဖျက်မည်:\n${names}`,'🧹'))return;
                for(const t of targets) d=E.deleteAccount(d,t.id);
                commit(d);showToast(`အကောင့် ${targets.length} ခု ဖျက်ပြီးပါပြီ`);
                openWalletTools('accounts');
            }
            if(action==='link') {
                const d=buildWalletData(),a=d.accountRegistry.find(a=>a.id===$('link_'+id).value);if(!a)throw new Error('အကောင့်ရွေးပါ');
                if(await showCustomConfirm('ချိတ်ဆက်မှု အတည်ပြုရန်',`${d.logicalBuckets.find(b=>b.id===id).physicalAcc} → ${a.name}\nငွေလွှဲမည်မဟုတ်ပါ။ လက်ကျန်များ မပြောင်းပါ။`,'🏦')) {recovery('before-link');commit(E.linkBucket(d,id,a.id));renderTools();}
            }
            if(action==='pair') {
                const d=buildWalletData(),next=E.reconcilePair(d,id,el.dataset.to);
                if(await showCustomConfirm('လွှဲငွေ နှစ်ဖက်ညှိရန်','အကောင့်လက်ကျန်များ မပြောင်းပါ။ ဤပမာဏကို ဝင်ငွေ/အသုံးစရိတ်မှ ဖယ်ပြီး လွှဲငွေတစ်ခုအဖြစ် သိမ်းမည်။ မူရင်းနှစ်ခုကို audit မှတ်တမ်းတွင် ထိန်းသိမ်းမည်။','🔄')){recovery('before-transfer-reconcile');commit(next);renderTools();}
            }
            if(action==='recover')return restorePreview(JSON.parse(localStorage.getItem('walletRecoveryBackups')||'[]')[Number(id)].data);
            if(action==='sms-ignore'){const d=buildWalletData(),s=d.smsInbox.find(s=>s.id===id);if(s){s.status='ignored';s.reviewedAt=Date.now();commit(d);renderTools();}}
            if(action==='sms-attach'){const d=buildWalletData(),s=d.smsInbox.find(s=>s.id===id),e=d.entries.find(e=>String(e.id)===el.dataset.to);if(!s||!e||s.status!=='pending')return;s.status='matched';s.entryId=e.id;s.reviewedAt=Date.now();e.smsSourceIds=[...new Set([...(e.smsSourceIds||[]),s.id])];e.updatedAt=Date.now();d.ledgerAudit.push({id:E.uid(),action:'attach-sms',smsId:s.id,entryId:e.id,at:new Date().toISOString()});commit(d);renderTools();}
            if(action==='sms') {
                const s=buildWalletData().smsInbox.find(s=>s.id===id);if(!s)return;
                cancelEdit();modal.style.display='none';$('dataModal').style.display='none';switchMainTab('home',document.querySelector('.nav-item'));$('entrySection').style.display='block';
                $('inputType').value=s.type;$('inputDate').value=s.dateStr;$('inputAmount').value=s.amount;$('inputAccount').value=s.account||accounts[0];toggleTransferUI();$('inputCurrency').value=s.currency;
                $('inputCategory').value=s.category==='General'?'General':s.category;$('inputMerchant').value=s.note||'';$('inputNote').value='SMS review';smsDraft=id;$('entrySection').scrollIntoView({behavior:'smooth'});
            }
            if(action==='statement') {
                const d=buildWalletData(),a=d.accountRegistry.find(a=>a.id===id),raw=$('statementActual').value,actual=Number(raw),date=$('statementDate').value;
                if(!raw||!Number.isFinite(actual)||!E.dateValid(date))throw new Error('Statement ပမာဏနှင့် ရက်စွဲ မှန်ကန်စွာ ဖြည့်ပါ');
                const asOf={...d,entries:d.entries.filter(e=>e.date<=date)},old=(E.balances(asOf)[a.name]||{})[a.currency]||0,diff=E.round(actual-old);
                if(!diff)return showToast('Statement နှင့် စာရင်းလက်ကျန် တူညီပါသည်');
                if(await showCustomConfirm('လက်ကျန်ညှိရန်',`${date}\n${money(old,a.currency)} → ${money(actual,a.currency)}\nဝင်ငွေ/အသုံးစရိတ်ထဲ မပါသော ညှိမှတ်တမ်း ${money(diff,a.currency)} ထည့်မည်။`,'🏦')){
                    const e={id:E.uid(),date,account:a.name,accountId:a.id,currency:a.currency,amount:Math.abs(diff),adjustmentSignedAmount:diff,beh:0,typeVal:'adj',category:'Statement reconciliation',updatedAt:Date.now()};E.validateEntry(e);d.entries.push(e);d.ledgerAudit.push({id:E.uid(),action:'statement-reconcile',date,accountId:id,previous:old,actual,entryId:e.id});commit(d);openWalletTools('accounts');
                }
            }
            if(action==='allocate') {
                const d=buildWalletData(),b=d.logicalBuckets.find(b=>b.id===id),a=b&&d.accountRegistry.find(a=>a.id===b.physicalAccountId);if(!a)throw new Error('ငွေစုအကောင့်ကို အရင်ချိတ်ပါ');
                const value=prompt('ရှိပြီးသားစုငွေမှ ဤရန်ပုံငွေသို့ ခွဲဝေမည့် ပမာဏ။ ပြန်လျှော့ရန် အနုတ်ဖြင့် ဖြည့်နိုင်သည်။');if(value===null)return;
                const amount=Number(value),next=E.allocate(d,id,amount);
                if(await showCustomConfirm('ရန်ပုံငွေ ခွဲဝေရန်',`${b.name}: ${money(b.balance,a.currency)} → ${money(b.balance+amount,a.currency)}\nဘဏ်အကောင့်လက်ကျန်နှင့် ဝင်/ထွက်စုစုပေါင်း မပြောင်းပါ။ ယခုလ ပန်းတိုင်ထည့်ငွေအဖြစ် မှတ်မည်။`,'💰')){commit(next);renderTools();}
            }
        }catch(e){showToast(e.message);}
    });
    updateUI = function () {
        base.update();
        const pending=buildWalletData().smsInbox.filter(s=>s.status==='pending').length;
        banner.style.display=pending?'flex':'none';
        banner.innerHTML=`<span>SMS စစ်ဆေးရန်</span><span class="review-count">${pending}</span>`;
    };
    // Salary rules explicitly choose whether percentages use gross plan cash or the remainder.
    const salaryBase=document.createElement('select');salaryBase.id='salaryPercentageBase';salaryBase.innerHTML=option('salary','ရာခိုင်နှုန်း = မူလလစာ၏ ရာခိုင်နှုန်း')+option('remaining','Fixed ပမာဏနုတ်ပြီး ကျန်ငွေ၏ ရာခိုင်နှုန်း');$('salaryRulesEditorContainer').before(salaryBase);
    const salaryStatus=document.createElement('p');salaryStatus.id='salaryPlanStatus';salaryStatus.style.cssText='font-size:12px;line-height:1.8';salaryBase.after(salaryStatus);
    function salaryEditor() {
        const d=buildWalletData();
        $('salaryRulesEditorContainer').innerHTML=(salaryPlan.rules||[]).map((r,i)=>`<div style="border-top:1px solid var(--border);padding:8px"><label>${esc(r.name)}</label><select id="salaryRuleType${i}">${option('fixed','သတ်မှတ်ပမာဏ',r.type==='fixed')}${option('percentage','ရာခိုင်နှုန်း',r.type==='percentage')}</select><input type="number" min="0" step="any" id="salaryRuleValue${i}" value="${r.value}"><select id="salaryRuleBucket${i}">${[['b_operating','နေ့စဉ်သုံးငွေ'],['b_wants','စိတ်ကြိုက်သုံးငွေ'],...d.logicalBuckets.map(b=>[b.id,b.name])].map(([id,n])=>option(id,n,id===r.bucketId)).join('')}</select></div>`).join('');
    }
    openSalaryPlannerModal=function(){$('inputSalaryDay').value=salaryPlan.salaryDay;$('inputSalaryAmount').value=salaryPlan.netSalaryExpected;salaryBase.value=salaryPlan.percentageBase||'salary';salaryEditor();text('salaryPlanStatus',E.salary(buildWalletData()).errors.join(' · '));$('salaryPlannerModal').style.display='flex';};
    saveSalaryPlanSettings=function(){try{
        const d=buildWalletData(),plan={...salaryPlan,salaryDay:Number($('inputSalaryDay').value),netSalaryExpected:Number($('inputSalaryAmount').value),percentageBase:salaryBase.value,rules:(salaryPlan.rules||[]).map((r,i)=>({...r,type:$('salaryRuleType'+i).value,value:Number($('salaryRuleValue'+i).value),bucketId:$('salaryRuleBucket'+i).value}))};
        const result=E.salary(d,plan);if(result.errors.length)throw new Error(result.errors.join(' · '));d.salaryPlan=plan;commit(d);$('salaryPlannerModal').style.display='none';showToast('လစာခွဲဝေမှု သိမ်းပြီးပါပြီ');
    }catch(e){text('salaryPlanStatus',e.message);showToast(e.message);}};
    renderSalaryWaterfallPreview=function(){const r=E.salary(buildWalletData());text('salaryExpectedAmount',money(salaryPlan.netSalaryExpected||0,salaryPlan.currency||budget.currency));text('salaryDayText',salaryPlan.salaryDay||15);$('salaryWaterfallPreview').innerHTML=r.rows.map(r=>`<div class="waterfall-step"><span>${esc(r.name)}</span><b>${money(r.amount,salaryPlan.currency||budget.currency)}</b></div>`).join('')+`<p style="font-size:12px;color:${r.errors.length?'var(--danger)':'var(--success)'}">${esc(r.errors.join(' · ')||'ကျန်ငွေ '+money(r.remaining,salaryPlan.currency||budget.currency))}</p>`;};
    renderGoalsProgressList=function(){
        const d=buildWalletData(),month=E.localDate().slice(0,7);
        $('goalsProgressList').innerHTML=financialGoals.map(g=>{const b=logicalBuckets.find(b=>b.id===g.bucketId),funded=E.funded(d,g.bucketId,month,g.currency);return `<div class="section-container"><b>${esc(g.name)}</b><p>${money(b?b.balance:0,g.currency)} / ${money(g.target,g.currency)}</p><small>ယခုလ ထည့်ပြီး ${money(Math.max(0,funded),g.currency)} · လိုသေး ${money(Math.max(0,g.monthlyContribution-funded),g.currency)}</small>${button('fund-goal',g.bucketId,'ယခု ပန်းတိုင်သို့ လွှဲရန်')}<button class="data-btn" onclick="openGoalManageModal(${Number(g.id)})">ပန်းတိုင်ပြင်ရန်</button></div>`;}).join('');
    };
    document.addEventListener('click',event=>{const el=event.target.closest('[data-wallet-action="fund-goal"]');if(!el)return;const d=buildWalletData(),b=d.logicalBuckets.find(b=>b.id===el.dataset.id),a=b&&d.accountRegistry.find(a=>a.id===b.physicalAccountId);if(!a||a.archived)return showToast('ရန်ပုံငွေကို အသုံးပြုနေသော ငွေစုအကောင့်နှင့် အရင်ချိတ်ပါ');const from=d.accountRegistry.find(a=>!a.archived&&['operating','cash'].includes(a.role));if(!from)return showToast('မူလအကောင့် ဖွင့်ပါ');modal.style.display='none';cancelEdit();switchMainTab('home',document.querySelector('.nav-item'));$('entrySection').style.display='block';$('inputType').value='tra';$('inputAccount').value=from.name;$('inputToAccount').value=a.name;toggleTransferUI();$('transferGoalBucket').value=b.id;$('inputDate').value=E.localDate();$('inputCategory').value=b.name;});
    const goalAccount=document.createElement('select');goalAccount.id='goalPhysicalAccount';$('goalInputMonthly').after(goalAccount);
    const baseGoalOpen=openGoalManageModal;
    openGoalManageModal=function(id){baseGoalOpen(id);const d=buildWalletData(),g=d.financialGoals.find(g=>String(g.id)===String(id)),b=g&&d.logicalBuckets.find(b=>b.id===g.bucketId);goalAccount.innerHTML=option('','ငွေစုအကောင့် ရွေးပါ')+d.accountRegistry.filter(a=>!a.archived&&['savings','emergency','sinking'].includes(a.role)).map(a=>option(a.id,a.name+' · '+a.currency,b&&b.physicalAccountId===a.id)).join('');};
    saveGoalItem=function(){try{const d=buildWalletData(),id=$('goalEditId').value,g=d.financialGoals.find(g=>String(g.id)===id),a=d.accountRegistry.find(a=>a.id===goalAccount.value),monthly=Number($('goalInputMonthly').value),target=Number($('goalInputTarget').value),name=$('goalInputName').value.trim(),date=$('goalInputTargetDate').value;if(!a||!name||!Number.isFinite(monthly)||monthly<0||!Number.isFinite(target)||target<=0||(date&&!E.dateValid(date)))throw new Error('ပန်းတိုင်၊ ပမာဏ၊ ငွေစုအကောင့်နှင့် ရက်စွဲ မှန်ကန်စွာ ဖြည့်ပါ');if(g&&g.currency!==a.currency)throw new Error('ရှိပြီးသားပန်းတိုင်၏ ငွေကြေးကို ပြောင်းမရပါ');if(g){Object.assign(g,{name,target,monthlyContribution:monthly,targetDate:date});let b=d.logicalBuckets.find(b=>b.id===g.bucketId);if(!b){b={id:g.bucketId||'b_goal_'+g.id,name,purpose:'goal',balance:0,target};g.bucketId=b.id;d.logicalBuckets.push(b);}b.physicalAccountId=a.id;b.physicalAcc=a.name;E.validateAllocations(d,[a.id]);}else{const id=E.uid(),bucketId='b_goal_'+id;d.financialGoals.push({id,name,target,monthlyContribution:monthly,targetDate:date,currency:a.currency,bucketId});d.logicalBuckets.push({id:bucketId,name,purpose:'goal',balance:0,target,physicalAccountId:a.id,physicalAcc:a.name,color:'#3b82f6'});}commit(d);$('goalManageModal').style.display='none';}catch(e){showToast(e.message);}};
    executeEmergencyWithdraw=async function(){try{
        const d=buildWalletData(),b=d.logicalBuckets.find(b=>b.id==='b_emergency'),amt=Number($('efWithdrawAmount').value),reason=$('efWithdrawReason').value.trim();
        const from=b&&d.accountRegistry.find(a=>a.id===b.physicalAccountId),to=d.accountRegistry.find(a=>!a.archived&&a.role==='operating'&&a.currency===budget.currency);
        if(!b||!from||!to)throw new Error('အရေးပေါ်ရန်ပုံငွေ၏ အကောင့်ကို အရင်ချိတ်ပါ');
        if(!reason||$('efTier3Input').value.trim().toUpperCase()!=='CONFIRM')throw new Error('အကြောင်းအရင်းနှင့် CONFIRM ဖြည့်ပါ');
        if(!Number.isFinite(amt)||amt<=0||b.balance<amt||((E.balances(d)[from.name]||{})[from.currency]||0)<amt)throw new Error('ထုတ်ယူငွေ/ရန်ပုံငွေ/အကောင့်လက်ကျန် မလုံလောက်ပါ');
        const e=E.createEntry(d,{id:E.uid(),date:E.localDate(),account:from.name,toAccount:to.name,amount:amt,currency:from.currency,typeVal:'tra',beh:0,bucket:'exclude',category:'Emergency withdrawal',note:reason,fromBucketId:b.id});
        d.entries.push(e);applyAllocation(d,e,1);d.sinkingFunds.push({id:E.uid(),name:'EF Recovery: '+reason,target:amt,current:0,monthly:Math.ceil(amt/4),currency:from.currency});commit(d);$('emergencyWithdrawModal').style.display='none';
    }catch(e){showToast(e.message);}};
    calcEmergencyFundMetrics=function(){const d=buildWalletData(),b=d.logicalBuckets.find(b=>b.purpose==='emergency'),a=b&&d.accountRegistry.find(a=>a.id===b.physicalAccountId);const linked=!!a,monthly=Number(emergencyFundConfig.monthlyLivingTarget)||0,targetMonths=Number(emergencyFundConfig.targetMonths)||6,target=monthly*targetMonths,current=linked?Math.min(b.balance,Math.max(0,(E.balances(d)[a.name]||{})[a.currency]||0)):0;return{current,target,targetMonths,monthsCovered:monthly?(current/monthly).toFixed(1):'0.0',pct:target?Math.min(100,Math.round(current/target*100)):0,isLocked:emergencyFundConfig.locked!==false,linked};};
    openCreditCardSettlementModal=function(){const d=buildWalletData();$('ccSettlementFromAcc').innerHTML=d.accountRegistry.filter(a=>!a.archived&&a.role!=='credit_card').map(a=>option(a.name,a.name)).join('');$('ccSettlementToAcc').innerHTML=d.accountRegistry.filter(a=>!a.archived&&a.role==='credit_card').map(a=>option(a.name,a.name)).join('');$('ccSettlementAmount').value=calcCreditCardObligation()||'';$('ccSettlementDate').value=E.localDate();$('creditCardSettlementModal').style.display='flex';};
    saveCreditCardSettlement=function(){try{const d=buildWalletData(),from=d.accountRegistry.find(a=>a.name===$('ccSettlementFromAcc').value),to=d.accountRegistry.find(a=>a.name===$('ccSettlementToAcc').value);if(!from||!to||to.role!=='credit_card')throw new Error('မူလအကောင့်နှင့် အကြွေးဝယ်ကတ် ရွေးပါ');if(from.currency!==to.currency)throw new Error('ငွေကြေးမတူလျှင် လွှဲငွေဖောင်မှ လက်ခံပမာဏနှင့် လွှဲပါ');d.entries.push(E.createEntry(d,{id:E.uid(),date:$('ccSettlementDate').value,account:from.name,toAccount:to.name,amount:Number($('ccSettlementAmount').value),currency:from.currency,beh:0,typeVal:'tra',bucket:'exclude',category:'Credit Card Settlement'}));commit(d);$('creditCardSettlementModal').style.display='none';}catch(e){showToast(e.message);}};

    // Recurrences retain their own accounts/currency and an exported occurrence key.
    const recurrenceAccount=document.createElement('select');recurrenceAccount.id='recAccount';$('recType').before(recurrenceAccount);
    const recurrenceCurrency=document.createElement('select');recurrenceCurrency.id='recCurrency';$('recType').before(recurrenceCurrency);
    const oldOpenRecurring=openRecurring;
    openRecurring=function(){oldOpenRecurring();const d=buildWalletData();recurrenceAccount.innerHTML=d.accountRegistry.filter(a=>!a.archived).map(a=>option(a.id,a.name)).join('');recurrenceCurrency.innerHTML=currencies.map(c=>option(c,c,c===budget.currency)).join('');};
    addRecurring=function(){try{const d=buildWalletData(),a=d.accountRegistry.find(a=>a.id===recurrenceAccount.value),day=Number($('recDay').value),amount=Number($('recAmount').value),name=$('recName').value.trim(),type=$('recType').value;const from=type==='tra'?d.accountRegistry.find(a=>a.name===$('recFromAcc').value):a,to=d.accountRegistry.find(a=>a.name===$('recToAcc').value);if(!name||!Number.isInteger(day)||day<1||day>31)throw new Error('အမည်နှင့် ရက် ၁ မှ ၃၁ ဖြည့်ပါ');const raw={id:E.uid(),date:E.localDate(),account:from&&from.name,toAccount:type==='tra'&&to?to.name:null,amount,currency:recurrenceCurrency.value,beh:type==='tra'?0:type==='inc'?1:-1,typeVal:type};E.createEntry(d,raw);if(type==='tra'&&to.currency!==from.currency)throw new Error('ငွေကြေးမတူသော လွှဲမှုကို လက်ခံပမာဏဖြင့် ကိုယ်တိုင်သွင်းပါ');d.recurring.push({id:E.uid(),name,day,amount,type,currency:raw.currency,accountId:from.id,fromAccount:from.name,toAccountId:type==='tra'?to.id:undefined,toAccount:type==='tra'?to.name:null});commit(d);renderRecurringList();}catch(e){showToast(e.message);}};
    checkRecurring=function(){try{const d=buildWalletData(),today=E.localDate(),month=today.slice(0,7),lastDay=new Date(Number(today.slice(0,4)),Number(today.slice(5,7)),0).getDate();let added=false;for(const r of d.recurring){const due=month+'-'+String(Math.min(lastDay,r.day)).padStart(2,'0'),key=r.id+':'+month;if(due>today||d.entries.some(e=>e.recurrenceKey===key)||localStorage.getItem(`rec_${Number(today.slice(0,4))}_${Number(today.slice(5,7))-1}_${r.id}`))continue;const a=d.accountRegistry.find(a=>a.id===r.accountId);if(!a||a.archived)continue;const e=E.createEntry(d,{id:E.uid(),date:due,account:a.name,toAccount:r.toAccount,amount:r.amount,currency:r.currency||a.currency,typeVal:r.type,beh:r.type==='tra'?0:r.type==='inc'?1:-1,category:r.name,recurrenceKey:key,source:'recurring'});d.entries.push(e);added=true;}if(added){applyWalletData(d);persistWalletData();}}catch(e){showToast('လစဉ်စာရင်းကို စစ်ဆေးပါ: '+e.message);}};
    renderRecurringList=function(){const d=buildWalletData();$('recList').innerHTML=d.recurring.map(r=>{const a=d.accountRegistry.find(a=>a.id===r.accountId);return `<div class="section-container"><b>${esc(r.name)} · ${r.day}</b><p>${money(r.amount,r.currency||(a&&a.currency)||'(ငွေကြေး မသတ်မှတ်ရသေး)')}</p><small>${esc(a?a.name:'မူလအကောင့် မသတ်မှတ်ရသေး။ ဖျက်ပြီး မှန်ကန်သောအကောင့်ဖြင့် ပြန်ထည့်ပါ။')}${r.toAccount?' → '+esc(r.toAccount):''}</small><button class="data-btn" type="button" data-recurrence-delete="${esc(r.id)}">ဖျက်ရန်</button></div>`;}).join('');};
    document.addEventListener('click',event=>{const el=event.target.closest('[data-recurrence-delete]');if(!el)return;const r=recurring.find(r=>String(r.id)===el.dataset.recurrenceDelete);if(r)delRecurring(r.id);});
    renderCategoryBuckets=function(){const box=$('categoryBucketsContainer');box.innerHTML='';for(const cat of categories){const row=document.createElement('label');row.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:8px;margin:8px 0';const name=document.createElement('span');name.textContent=cat;const select=document.createElement('select');select.style.width='130px';select.innerHTML=[['needs','လိုအပ်'],['wants','လိုချင်'],['savings','စုဆောင်း'],['exclude','Exclude']].map(([v,n])=>option(v,n,getCategoryBucket(cat)===v)).join('');select.addEventListener('change',()=>updateCategoryBucket(cat,select.value));row.append(name,select);box.appendChild(row);}};

    // Explicit FX estimates: unknown rates are never replaced with 1.
    function conversion(amount,currency){const rate=currency===fireData.baseCurrency?1:Number(fireData.exchangeRates[currency]);return Number.isFinite(rate)&&rate>0?amount*rate:null;}
    function fxNote(){return 'လက်ဖြင့်သတ်မှတ်နှုန်း · '+(fireData.rateUpdatedAt?fireData.rateUpdatedAt.slice(0,10):'နှုန်းရက်စွဲ မသတ်မှတ်ရသေး');}
    const oldRate=updateExchangeRate;updateExchangeRate=function(currency,value){if(!Number.isFinite(Number(value))||Number(value)<=0)return showToast('လဲလှယ်နှုန်း သုညထက်ကြီးရပါမည်');fireData.rateUpdatedAt=new Date().toISOString();oldRate(currency,value);persistWalletData();};
    changeBaseCurrency=function(){const next=$('nwBaseCurrency').value,old=fireData.baseCurrency,rate=next===old?1:Number(fireData.exchangeRates[next]);if(!Number.isFinite(rate)||rate<=0){$('nwBaseCurrency').value=old;return showToast('အခြေခံငွေကြေးအသစ်၏ လဲလှယ်နှုန်းကို အရင်ဖြည့်ပါ');}const rates={};for(const [c,n]of Object.entries({...fireData.exchangeRates,[old]:1})){if(Number.isFinite(n)&&n>0)rates[c]=n/rate;}rates[next]=1;fireData.exchangeRates=rates;fireData.baseCurrency=next;persistWalletData();renderExchangeRates();renderWealth();};
    renderExchangeRates=function(){const box=$('exchangeRatesContainer');box.innerHTML='<p style="font-size:11px">'+esc(fxNote())+'</p>';for(const c of currencies.filter(c=>c!==fireData.baseCurrency)){const row=document.createElement('label');row.textContent='1 '+c+' = ';const input=document.createElement('input');input.type='number';input.step='any';input.min='0';input.value=Number.isFinite(fireData.exchangeRates[c])?fireData.exchangeRates[c]:'';input.placeholder='နှုန်း ဖြည့်ပါ';input.addEventListener('change',()=>updateExchangeRate(c,input.value));row.appendChild(input);row.append(' '+fireData.baseCurrency);box.appendChild(row);}};
    calcNetWorth=function(){const bal=E.balances(buildWalletData()),missing=new Set();let total=0;for(const cs of Object.values(bal))for(const [c,n]of Object.entries(cs)){const v=conversion(n,c);if(v===null)missing.add(c);else total+=v;}text('netWorthDisplay',Math.round(total).toLocaleString());text('netWorthBaseCurr',fireData.baseCurrency+' · '+fxNote()+(missing.size?' · နှုန်းမရှိ၍ မပါဝင်: '+[...missing].join(', '):''));};
    const passive=s=>s.incomeKind==='passive'||(s.incomeKind!=='active'&&!/salary|လစာ|급여|월급/i.test(s.name||''));
    calcFIRE=function(){const expense=Number($('fireMonthlyExpense').value)||0,withdraw=Number($('fireWithdrawalRate').value)||4;let total=0;const missing=new Set();for(const s of fireData.passiveIncomeSources.filter(passive)){const v=conversion(Number(s.amount)||0,s.currency);if(v===null)missing.add(s.currency);else total+=v;}const ratio=expense>0?Math.round(total/expense*100):0;text('fireTargetNumber',money(expense*12/(withdraw/100),fireData.baseCurrency));text('fireProgressPercent',ratio+'%');$('fireProgressBar').style.width=Math.min(100,ratio)+'%';text('fireSummaryText',`Passive income ${money(total,fireData.baseCurrency)} · ${fxNote()}${missing.size?' · နှုန်းမရှိ: '+[...missing].join(', '):''}။ လစာကို မထည့်တွက်ပါ။`);fireData.monthlyExpenseInput=expense;fireData.withdrawalRateInput=withdraw;renderPassiveList();};
    renderPassiveList=function(){$('passiveIncomeList').innerHTML=fireData.passiveIncomeSources.map((s,i)=>`<div class="daily-item"><span>${esc(s.name)} · ${money(s.amount,s.currency)}<small style="display:block">${passive(s)?'Passive income':'လစာ / Active income (FIRE တွင် မပါ)'}</small></span><button type="button" class="data-btn" data-income-index="${i}">အမျိုးအစားပြောင်း</button></div>`).join('');};
    document.addEventListener('click',event=>{const el=event.target.closest('[data-income-index]');if(!el)return;const s=fireData.passiveIncomeSources[Number(el.dataset.incomeIndex)];if(s){s.incomeKind=passive(s)?'active':'passive';persistWalletData();calcFIRE();}});
    const incomeKind=document.createElement('select');incomeKind.id='passiveIncomeKind';incomeKind.innerHTML=option('passive','Passive income')+option('active','လစာ / Active income');$('passiveCurrency').after(incomeKind);
    savePassiveSource=function(){const name=$('passiveName').value.trim(),amount=Number($('passiveAmount').value),currency=$('passiveCurrency').value;if(!name||!Number.isFinite(amount)||amount<=0||!currency)return showToast('ဝင်ငွေအမည်၊ ပမာဏနှင့် ငွေကြေး ဖြည့်ပါ');fireData.passiveIncomeSources.push({id:E.uid(),name,amount,currency,incomeKind:/salary|လစာ|급여|월급/i.test(name)?'active':incomeKind.value});persistWalletData();$('passiveModal').style.display='none';calcFIRE();};
    calc503020=function(){const d=buildWalletData(),list=getFilteredData(),sums={needs:0,wants:0,savings:0};let income=0;for(const e of reportingEntries(list)){const v=conversion(e.amount,e.currency);if(v===null)continue;if(e.beh===1)income+=v;else if(e.beh===-1){const b=E.bucket(d,e);if(sums[b]!==undefined)sums[b]+=v;}else if(E.transfer(e)){const a=d.accountRegistry.find(a=>a.id===e.accountId),b=d.accountRegistry.find(a=>a.id===e.toAccountId),l=E.legs(e);const fromSaving=a&&['savings','emergency','sinking'].includes(a.role),toSaving=b&&['savings','emergency','sinking'].includes(b.role);if(toSaving&&!fromSaving)sums.savings+=conversion(l.to,l.toCurrency)||0;if(fromSaving&&!toSaving)sums.savings-=conversion(l.from,l.fromCurrency)||0;}}
        const pct=k=>income>0?Math.round(sums[k]/income*100):0;for(const [key,cap]of [['needs','Needs'],['wants','Wants'],['savings','Savings']]){text('analysis'+cap+'Val',pct(key)+'% ('+money(sums[key],fireData.baseCurrency)+')');$('analysis'+cap+'Bar').style.width=Math.min(100,Math.max(0,pct(key)))+'%';}updateBudgetDonut(Math.max(0,sums.needs),Math.max(0,sums.wants),Math.max(0,sums.savings),pct('needs'),pct('wants'),pct('savings'));renderCategoryBuckets();};

    // The linked MMK account view is installed by wallet-mmk.js.
    function downloadBlobWeb(fileName, content, mimeType) {
        try {
            const blob = new Blob([content], { type: mimeType });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = fileName;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            showToast('Downloaded: ' + fileName);
        } catch (e) {
            showToast('Export failed: ' + e.message);
        }
    }
    exportData = function () {
        const d = buildWalletData();
        const json = JSON.stringify(d);
        const fileName = `Wallet_Backup_${Date.now()}.json`;
        const bridge = getNativeBridge();
        if (bridge && typeof bridge.saveFile === 'function') {
            bridge.saveFile(fileName, json, 'application/json');
        } else {
            downloadBlobWeb(fileName, json, 'application/json');
        }
    };
    exportExcel=function(){const cols=['Date','Type','Account','To account','Category','Merchant','Amount','Currency','Received amount','Received currency','Fee','Adjustment signed amount','Note'];const rows=entries.map(e=>{const l=E.legs(e);return[e.date,e.typeVal,e.account,e.toAccount,e.category,e.merchant,e.amount,e.currency,E.transfer(e)?l.to:'',E.transfer(e)?l.toCurrency:'',E.transfer(e)?l.fee:0,e.adjustmentSignedAmount||'',e.note];});const table='<html><head><meta charset="UTF-8"></head><body><table border="1"><tr>'+cols.map(c=>'<th>'+c+'</th>').join('')+'</tr>'+rows.map(r=>'<tr>'+r.map(c=>'<td style="mso-number-format:\'\\@\'">'+esc(c)+'</td>').join('')+'</tr>').join('')+'</table><p>Currency totals</p>'+summaryHtml(entries)+'</body></html>';const bridge=getNativeBridge();const fileName='Wallet_'+E.localDate()+'.xls';if(bridge&&typeof bridge.saveFile==='function')bridge.saveFile(fileName,table,'application/vnd.ms-excel');else downloadBlobWeb(fileName,table,'application/vnd.ms-excel');};
    window.WalletApp = {
        restorePreview,
        openWalletTools,
        commit,
        reportingEntries,
        syncCtrl,
        webDrive,
        vault,
        getStateStorageKey,
        saveState,
        loadState,
        recoverMissingLocalRecords,
        recoverFromLocalVaultIfNeeded,
        updateSyncStatusUI,
        autoSyncFromCloud,
        autoBackupToCloudNow,
        savePreference
    };
    window.renderLogicalBucketsList=function(){
        let el=$('walletLogicalBuckets');
        if(!el){el=document.createElement('div');el.id='walletLogicalBuckets';$('accList').after(el);}
        const wasOpen=!!el.querySelector('details[open]'),d=buildWalletData(),bal=E.balances(d);
        el.innerHTML=`<details class="wallet-fold"${wasOpen?' open':''}><summary>ရန်ပုံငွေများ <span class="fold-count">${d.logicalBuckets.length} ခု ⌄</span></summary>${help('ခွဲဝေထားသော ငွေကို ကြည့်ရန်','<p>ဘဏ်လက်ကျန်ထဲရှိ ငွေကိုသာ ခွဲမှတ်ထားသည်။</p>'+d.accountRegistry.filter(a=>['savings','emergency','sinking'].includes(a.role)).map(a=>{const allocated=d.logicalBuckets.filter(b=>b.physicalAccountId===a.id).reduce((s,b)=>s+b.balance,0),actual=(bal[a.name]||{})[a.currency]||0;return `<p><b>${esc(a.name)}</b><br>လက်ကျန် ${esc(money(actual,a.currency))}<br>ခွဲဝေပြီး ${esc(money(allocated,a.currency))}<br>မခွဲရသေး ${esc(money(actual-allocated,a.currency))}</p>`;}).join(''))}${d.logicalBuckets.map(b=>{const a=d.accountRegistry.find(a=>a.id===b.physicalAccountId);return `<div class="bucket-row"><div class="bucket-heading"><b>${esc(b.name)}</b><span>${amountHtml(b.balance,a?a.currency:'ငွေကြေး စစ်ဆေးရန်')}</span></div><small>${esc(a?a.name:'အကောင့် မချိတ်ရသေး')}</small>${a?button('allocate',b.id,'ခွဲဝေငွေ ပြင်ရန်'):''}</div>`;}).join('')}${button('tools','buckets','အကောင့်ချိတ်ဆက်ရန်')}</details>`;
    };
    calcEfRecoveryPlan=function(){const amount=Number($('efWithdrawAmount').value)||0;const el=$('efRecoveryPlanText')||$('efRecoveryPlan');if(el)el.textContent=`${money(Math.ceil(amount/4),budget.currency)} စီ လေးလ ပြန်ဖြည့်ရန် စီစဉ်နိုင်ပါသည်။ အမှန်တကယ် ပြန်ဖြည့်သည့် လွှဲမှုကို ကိုယ်တိုင် အတည်ပြုသွင်းရပါမည်။`;};
    calcWeeklyPacerMetrics=function(){const safe=calcSafeToSpend(),clock=E.budgetDays(budget),days=clock.state==='active'?clock.days:0,weeks=Math.max(1,Math.ceil(days/7)),start=new Date();start.setDate(start.getDate()-6);const d=buildWalletData(),spent=E.budgetBreakdown(d,{...budget,start:E.localDate(start),end:E.localDate()}).spent,weekly=days?Math.round(Math.max(0,safe.safeToSpend)/weeks):0,status=safe.safeToSpend<=0||spent>weekly?'slowdown':spent>weekly*0.75?'caution':'ontrack';return{weeklyLimit:weekly,dailyLimit:days?Math.round(Math.max(0,safe.safeToSpend)/days):0,weeklySpent:spent,daysRemaining:days,weeksRemaining:weeks,status,statusText:status==='slowdown'?'အသုံးစရိတ် စစ်ဆေးပါ':status==='caution'?'သတိထားသုံးရန်':'ပုံမှန်'};};
    renderControlCenter=function(){base.control();text('ccUnbilledBal','Statement နှင့် သီးခြားညှိရန်');if(!calcEmergencyFundMetrics().linked)text('efMonthsCovered','ရန်ပုံငွေနှင့် အကောင့်ကို အရင်ချိတ်ပါ');};
})();
