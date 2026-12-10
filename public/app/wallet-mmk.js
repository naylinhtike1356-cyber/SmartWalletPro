/* MMK Ledger is an account projection of the canonical Wallet document. */
(function () {
    'use strict';
    const E=WalletEngine,$=id=>document.getElementById(id);
    const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const num=n=>E.round(n).toLocaleString(),money=(n,c='MMK')=>num(n)+' '+c;
    const opt=(v,n,selected=false)=>`<option value="${esc(v)}"${selected?' selected':''}>${esc(n)}</option>`;
    const btn=(action,id,label)=>`<button type="button" class="data-btn" data-mmk-action="${action}" data-id="${esc(id)}">${esc(label)}</button>`;
    const labels={income:'ဝင်ငွေ',expense:'အသုံးစရိတ်',transfer_in:'အကောင့်လွှဲဝင်',transfer_out:'အကောင့်လွှဲထွက်',internal:'အတွင်းလွှဲ',adjustment:'လက်ကျန်ညှိမှု'};
    let filter='all',legacyKey='';
    $('view-ledger').innerHTML=`<div class="mmk-heading"><h3 class="page-title">မြန်မာငွေ</h3><button type="button" class="mmk-transfer-btn" data-mmk-action="transfer">လွှဲဝင် ＋</button></div>
        <label class="mmk-account-label" for="mmkAccount">အကောင့်</label><select id="mmkAccount" aria-label="မြန်မာငွေအကောင့်"></select>
        <div class="mmk-balance-card"><small id="mmkBalanceLabel">လက်ရှိလက်ကျန်</small><strong id="ledgerBalance">0</strong><span>MMK</span>
        <div class="mmk-period-totals"><div><small>ဤလ ငွေဝင်</small><b id="ledgerTotalInc">0</b></div><div><small>ဤလ ငွေထွက်</small><b id="ledgerTotalExp">0</b></div></div></div>
        <details class="wallet-fold mmk-period"><summary>ကာလလက်ကျန် <span aria-hidden="true">⌄</span></summary><div id="mmkPeriodDetails"></div></details>
        <div id="mmkAccountNotice"></div><button type="button" id="mmkLegacyButton" class="data-btn" data-mmk-action="legacy"></button>
        <div class="tab-bar-ledger mmk-filters"><button type="button" class="active" data-mmk-action="filter" data-id="all">အားလုံး</button><button type="button" data-mmk-action="filter" data-id="inc">ငွေဝင်</button><button type="button" data-mmk-action="filter" data-id="exp">ငွေထွက်</button></div>
        <div id="mmkRows"></div><button type="button" class="ledger-fab" data-mmk-action="add" aria-label="မြန်မာငွေ စာရင်းသွင်းရန်">＋</button>`;
    const nav=document.querySelectorAll('.nav-item')[1];
    nav.lastChild.textContent='မြန်မာငွေ';
    const modal=document.createElement('div');modal.id='mmkLegacyModal';modal.className='modal';
    modal.innerHTML='<div class="modal-content"><div class="tool-header"><h3 id="mmkModalTitle">စာရင်းအဟောင်းများ</h3><button type="button" class="tool-close" data-mmk-action="close" aria-label="ပိတ်ရန်">×</button></div><div id="mmkModalBody"></div></div>';
    document.body.append(modal);
    function accounts(d,activeOnly=false){return d.accountRegistry.filter(a=>a.currency==='MMK'&&(!activeOnly||!a.archived));}
    function selected(d){return d.accountRegistry.find(a=>a.id===$('mmkAccount').value&&a.currency==='MMK');}
    function monthRange(){const y=currentDate.getFullYear(),m=currentDate.getMonth();return {start:E.localDate(new Date(y,m,1)),end:E.localDate(new Date(y,m+1,0))};}
    function movementText(r){
        if(r.kind==='transfer_in'||r.kind==='transfer_out'||r.kind==='internal')return r.account+' → '+r.toAccount;
        return r.account+(r.merchant?' · '+r.merchant:'');
    }
    renderLedger=function(){
        const d=buildWalletData(),list=accounts(d),preferred=$('mmkAccount').value||localStorage.getItem('mmkLedgerAccountId');
        const value=preferred==='all'?'all':list.some(a=>a.id===preferred)?preferred:(list.find(a=>!a.archived)||list[0])?.id||'all';
        $('mmkAccount').innerHTML=opt('all','မြန်မာငွေ အကောင့်အားလုံး',value==='all')+list.map(a=>opt(a.id,a.name+(a.archived?' · အကောင့်ဟောင်း':''),a.id===value)).join('');
        const a=selected(d),range=monthRange(),view=E.accountLedger(d,{accountId:value,currency:'MMK',...range});
        $('ledgerBalance').textContent=num(view.balance);
        $('ledgerTotalInc').textContent='+'+num(view.incoming);
        $('ledgerTotalExp').textContent='−'+num(view.outgoing);
        $('mmkPeriodDetails').innerHTML=`<p class="field-hint">${range.start} → ${range.end}</p><div class="mmk-details-row"><span>အဖွင့်လက်ကျန်</span><b>${money(view.opening)}</b></div><div class="mmk-details-row"><span>ငွေဝင်</span><b>${money(view.incoming)}</b></div><div class="mmk-details-row"><span>ငွေထွက်</span><b>${money(view.outgoing)}</b></div><div class="mmk-details-row"><span>လက်ကျန်ညှိမှု</span><b>${money(view.adjustments)}</b></div><div class="mmk-details-row"><span>ကာလအဆုံးလက်ကျန်</span><b>${money(view.closing)}</b></div><p class="field-hint">အကောင့်လွှဲဝင်သည် ဝင်ငွေသစ် မဟုတ်ပါ။</p>`;
        $('mmkAccountNotice').innerHTML=!list.length?'<p class="field-hint">MMK အကောင့်ကို အရင်ထည့်ပါ။</p>'+btn('new-account','','အကောင့် စီမံရန်'):a?.archived?'<p class="field-hint">အကောင့်ဟောင်းကို ကြည့်နေသည်။ စာရင်းသစ်ထည့်ရန် Archived ကို အရင်ဖြုတ်ပါ။</p>'+btn('account',a.id,'ဤအကောင့် ပြင်ဆင်ရန်'):'';
        const pending=d.bankEntries.filter(r=>!d.legacyLedgerLinks.some(l=>l.legacyKey===r.legacyKey&&l.action!=='pending')).length;
        $('mmkLegacyButton').style.display=d.bankEntries.length?'flex':'none';
        $('mmkLegacyButton').textContent=`အဟောင်းစာရင်း ${d.bankEntries.length} ခု · စစ်ရန် ${pending} ခု`;
        const rows=[...view.rows].reverse().filter(r=>filter==='all'||(filter==='inc'?r.amount>0:r.amount<0));
        $('mmkRows').innerHTML=rows.map(r=>`<article class="mmk-row"><button type="button" class="mmk-row-main" data-mmk-action="edit" data-id="${esc(r.entryId)}"><span class="mmk-row-copy"><span class="mmk-row-date">${esc(r.date)} · ${labels[r.kind]}</span><b>${esc(r.category)}</b><small>${esc(movementText(r))}</small>${r.fee?'<small>ဝန်ဆောင်ခ '+esc(money(r.fee))+'</small>':''}</span><span class="mmk-row-value ${r.amount>0?'text-inc':r.amount<0?'text-exp':''}">${r.kind==='internal'&&r.amount===0?'↔ '+num(r.principal):(r.amount>0?'+':'')+num(r.amount)}<small>MMK</small><span class="mmk-running">လက်ကျန်<br>${num(r.balance)}</span></span></button><button type="button" class="entry-delete" data-mmk-action="delete" data-id="${esc(r.entryId)}" aria-label="${esc(r.category+' ဖျက်ရန်')}">×</button></article>`).join('')||'<div class="empty-state">ဤလအတွက် စာရင်းမရှိသေးပါ</div>';
        document.querySelectorAll('.mmk-filters button').forEach(b=>{b.classList.toggle('active',b.dataset.id===filter);b.setAttribute('aria-pressed',String(b.dataset.id===filter));});
    };
    $('mmkAccount').addEventListener('change',()=>{const val=$('mmkAccount').value;localStorage.setItem('mmkLedgerAccountId',val);if(window.WalletApp&&WalletApp.savePreference)WalletApp.savePreference('mmkLedgerAccountId',val);renderLedger();});
    function openAccount(id){WalletApp.openWalletTools('accounts');const b=[...document.querySelectorAll('#walletToolBody [data-wallet-action="account"]')].find(b=>b.dataset.id===id);if(b)b.click();}
    function entryForm(type,a){
        const d=buildWalletData();
        if(!a||a.archived)throw new Error('အသုံးပြုနေသော MMK အကောင့်ကို ရွေးပါ');
        let from=a;
        if(type==='tra'){
            from=d.accountRegistry.find(x=>!x.archived&&x.currency==='KRW'&&x.role!=='credit_card')||d.accountRegistry.find(x=>!x.archived&&x.currency!=='MMK'&&x.role!=='credit_card');
            if(!from)throw new Error('လွှဲထွက်မည့် နိုင်ငံခြားငွေအကောင့်ကို အရင်ထည့်ပါ');
        }
        modal.style.display='none';cancelEdit();switchMainTab('home',document.querySelector('.nav-item'));
        $('entrySection').style.display='block';$('historySection').style.display='none';
        $('inputType').value=type;$('inputAccount').value=from.name;$('inputCurrency').value=from.currency;
        $('inputToAccount').value=type==='tra'?a.name:'';$('inputDate').value=E.localDate();$('inputCategory').value=type==='tra'?'မြန်မာဘဏ်သို့ လွှဲငွေ':'';
        toggleTransferUI();$('entrySection').scrollIntoView({behavior:'smooth',block:'start'});
    }
    function create(type){
        const d=buildWalletData(),a=selected(d),list=accounts(d,true);
        if(a)return entryForm(type,a);
        if(!list.length)throw new Error('အသုံးပြုနေသော MMK အကောင့်ကို အရင်ထည့်/ဖွင့်ပါ');
        if(list.length===1)return entryForm(type,list[0]);
        $('mmkModalTitle').textContent='အကောင့်ရွေးပါ';
        $('mmkModalBody').innerHTML='<label for="mmkCreateAccount">ငွေစာရင်းအကောင့်</label><select id="mmkCreateAccount">'+list.map(a=>opt(a.id,a.name)).join('')+'</select>'+btn('create-next',type,'ဆက်ရန်');modal.style.display='flex';
    }
    openLedgerAdd=function(){try{create('exp');}catch(e){showToast(e.message);}};
    saveLedgerEntry=function(){return openLedgerAdd();};
    // Old bankEntries are immutable history. Only the migration workflow can link them.
    deleteLedgerEntry=function(id){return delEntry(id);};
    function legacyList(){
        legacyKey='';const d=buildWalletData();$('mmkModalTitle').textContent='စာရင်းအဟောင်းများ';
        $('mmkModalBody').innerHTML='<p class="field-hint">မစစ်ရသေးသော အဟောင်းများကို အလိုအလျောက် မပေါင်းထားပါ။ ချိတ်ဆက်ပြီး/စစ်ရန် စာရင်းများကို အောက်တွင် ကြည့်နိုင်သည်။ ပြောင်းရွှေ့မီ JSON Backup ထုတ်ထားပါ။</p>'+btn('export','','JSON Backup ထုတ်ရန်')+d.bankEntries.map(r=>{
            const link=d.legacyLedgerLinks.find(l=>l.legacyKey===r.legacyKey&&l.action!=='pending'),exists=link&&d.entries.some(e=>String(e.id)===String(link.entryId));
            const status=!link?'မစစ်ရသေး':link.action==='archive'?'အဟောင်းအဖြစ် ထိန်းထား':exists?'ချိတ်ဆက်ပြီး':'မူလစာရင်း ဖျက်ထား';
            return `<div class="mmk-legacy-row"><small>${esc(r.date)} · ${esc(r.currency||'ငွေကြေး မသတ်မှတ်ရသေး')}</small><b>${esc(r.desc)}</b><strong>${r.type==='exp'?'−':'+'}${num(r.amount)}</strong><small>${status}</small>${!link?btn('review',r.legacyKey,'စစ်ဆေးရန်'):exists?btn('view-linked',String(link.entryId),'ပင်မစာရင်း ကြည့်ရန်'):''}${link&&['archive','link'].includes(link.action)?btn('reopen',r.legacyKey,'ပြန်စစ်ရန်'):''}</div>`;
        }).join('');modal.style.display='flex';
    }
    function review(key){
        legacyKey=key;const d=buildWalletData(),r=d.bankEntries.find(r=>r.legacyKey===key),a=selected(d),list=accounts(d);
        if(!r)throw new Error('အဟောင်းစာရင်း မတွေ့ပါ');
        $('mmkModalTitle').textContent='အဟောင်းစာရင်း စစ်ဆေးရန်';
        $('mmkModalBody').innerHTML=`<div class="mmk-review-summary"><small>${esc(r.date)}</small><b>${esc(r.desc)}</b><strong>${r.type==='exp'?'−':'+'}${num(r.amount)} ${esc(r.currency||'ငွေကြေး မသတ်မှတ်ရသေး')}</strong></div><label for="mmkLegacyAction">လုပ်ဆောင်ချက်</label><select id="mmkLegacyAction">${opt('','ရွေးပါ')}${opt('link','ပင်မစာရင်းတွင် ရှိပြီးသားနှင့် ချိတ်ရန်')}${opt('import','သီးခြား MMK စာရင်းအသစ်အဖြစ် ထည့်ရန်')}${r.type==='inc'?opt('fx','နိုင်ငံခြားပို့ငွေနှင့် FX Transfer အဖြစ် ချိတ်ရန်'):''}${opt('archive','အဟောင်းအဖြစ်သာ ထိန်းထားရန်')}</select><div id="mmkLegacyFields"><label for="mmkLegacyAccount">ဤငွေပါဝင်သော မြန်မာအကောင့်</label><select id="mmkLegacyAccount">${opt('','အကောင့် ရွေးပါ')}${list.map(x=>opt(x.id,x.name+(x.archived?' · အကောင့်ဟောင်း':''),a?.id===x.id)).join('')}</select><label class="mmk-check"><input type="checkbox" id="mmkConfirmCurrency"> ဤအဟောင်းပမာဏသည် MMK ဖြစ်ကြောင်း အတည်ပြုသည်</label><div id="mmkLinkFields"><label>ရှိပြီးသားစာရင်း</label><select id="mmkLegacyMatch"></select></div><div id="mmkImportFields"><label>Category</label><input id="mmkLegacyCategory" placeholder="ဥပမာ — မိသားစုထောက်ပံ့"><label>Budget အမျိုးအစား</label><select id="mmkLegacyBucket">${[['needs','လိုအပ်'],['wants','လိုချင်'],['savings','စုဆောင်း'],['exclude','ကျော်ရန်']].map(([v,n])=>opt(v,n)).join('')}</select><p class="field-hint">ထပ်နေသောစာရင်း မရှိမှသာ အသစ်ထည့်ပါ။ ကိုယ့်ဘဏ်မှလွှဲလာသောငွေဆို FX ချိတ်ဆက်မှုကို သုံးပါ။</p></div><div id="mmkFxFields"><label>ရက်တူသော နိုင်ငံခြားငွေ ထွက်ငွေ</label><select id="mmkLegacyFx"></select><label>မူလဖြတ်ငွေထဲ ပါပြီးသား ဝန်ဆောင်ခ</label><input type="number" min="0" step="any" id="mmkLegacyFee" value="0"><p id="mmkFxSummary" class="field-hint"></p></div></div><div id="mmkLegacyWarning" class="field-hint"></div>${btn('preview','','အရင် / အပြီး Preview')}${btn('legacy','','နောက်သို့')}`;
        refreshReview();modal.style.display='flex';
    }
    function refreshReview(){
        if(!legacyKey||!$('mmkLegacyAction'))return;
        const d=buildWalletData(),r=d.bankEntries.find(r=>r.legacyKey===legacyKey),action=$('mmkLegacyAction').value,id=$('mmkLegacyAccount').value;
        $('mmkLegacyFields').style.display=action&&action!=='archive'?'block':'none';
        $('mmkLinkFields').style.display=action==='link'?'block':'none';$('mmkImportFields').style.display=action==='import'?'block':'none';$('mmkFxFields').style.display=action==='fx'?'block':'none';
        const oldMatch=$('mmkLegacyMatch').value,oldFx=$('mmkLegacyFx').value;
        const matches=id?E.legacyCandidates(d,legacyKey,id):[];
        $('mmkLegacyMatch').innerHTML=opt('','စာရင်းကို ရွေးပါ')+matches.map(x=>opt(x.entryId,x.date+' · '+(x.category||labels[x.kind])+' · '+money(x.amount),String(x.entryId)===oldMatch)).join('');
        const sources=d.entries.filter(e=>e.date===r.date&&e.beh===-1&&!E.transfer(e)&&e.currency!=='MMK');
        $('mmkLegacyFx').innerHTML=opt('','ပို့ငွေကို ရွေးပါ')+sources.map(e=>opt(e.id,e.account+' · '+money(e.amount,e.currency)+' · '+e.category,String(e.id)===oldFx)).join('');
        $('mmkLegacyWarning').textContent=action==='link'&&!matches.length?'ရက်၊ အကောင့်နှင့် ပမာဏကိုက်သော စာရင်းမတွေ့ပါ။ မသေချာလျှင် အဟောင်းအဖြစ် ထိန်းထားပါ။':action==='fx'&&!sources.length?'ရက်တူသော နိုင်ငံခြားငွေ ထွက်ငွေမတွေ့ပါ။ ပမာဏမတူတာကို ခန့်မှန်းပြီး မချိတ်ပါနှင့်။':action==='archive'?'အဟောင်းမှတ်တမ်းကို ထိန်းထားပြီး Wallet လက်ကျန် မပြောင်းပါ။':'';
        refreshFee();
    }
    function refreshFee(){
        const d=buildWalletData(),e=d.entries.find(e=>String(e.id)===$('mmkLegacyFx')?.value);
        if($('mmkFxSummary'))$('mmkFxSummary').textContent=e?'မူလဘဏ်ဖြတ်ငွေ '+money(e.amount,e.currency)+' = လွှဲငွေ '+money(e.amount-Number($('mmkLegacyFee').value||0),e.currency)+' + ဝန်ဆောင်ခ။ မူလဘဏ်လက်ကျန် မပြောင်းပါ။':'';
    }
    function financialState(d){return JSON.stringify([d.entries,d.accountRegistry,d.logicalBuckets,d.bankEntries,d.legacyLedgerLinks]);}
    function previewText(before,after){
        const b=E.balances(before),a=E.balances(after),lines=[];
        for(const account of after.accountRegistry)for(const c of new Set([...Object.keys(b[account.name]||{}),...Object.keys(a[account.name]||{})])){
            const old=b[account.name]?.[c]||0,next=a[account.name]?.[c]||0;
            if(old!==next)lines.push(account.name+': '+money(old,c)+' → '+money(next,c));
        }
        if(!lines.length)lines.push('အကောင့်လက်ကျန်များ မပြောင်းပါ။');
        const t1=E.totals(before.entries),t2=E.totals(after.entries);
        for(const c of new Set([...Object.keys(t1),...Object.keys(t2)]))for(const [k,label]of [['income','ဝင်ငွေ'],['expense','အသုံးစရိတ်']]){
            const old=t1[c]?.[k]||0,next=t2[c]?.[k]||0;if(old!==next)lines.push(label+': '+money(old,c)+' → '+money(next,c));
        }
        lines.push('ပင်မစာရင်း '+before.entries.length+' → '+after.entries.length+' ခု','မူရင်း Ledger အဟောင်းကို ဆက်ထိန်းထားမည်။');return lines.join('\n');
    }
    async function preview(){
        const choice={action:$('mmkLegacyAction').value,accountId:$('mmkLegacyAccount').value,currency:$('mmkConfirmCurrency').checked?'MMK':'',entryId:$('mmkLegacyAction').value==='fx'?$('mmkLegacyFx').value:$('mmkLegacyMatch').value,fee:Number($('mmkLegacyFee').value),category:$('mmkLegacyCategory').value.trim(),bucket:$('mmkLegacyBucket').value};
        const before=buildWalletData(),next=E.resolveLegacy(before,legacyKey,choice),key=legacyKey;
        modal.style.display='none';
        const accepted=await showCustomConfirm('မြန်မာငွေစာရင်း ချိတ်ဆက်ရန်',previewText(before,next),'🇲🇲');
        if(!accepted){modal.style.display='flex';return;}
        const current=buildWalletData();if(financialState(current)!==financialState(before)){modal.style.display='flex';throw new Error('စာရင်းပြောင်းသွားပါသည်။ Preview ကို ပြန်စစ်ပါ');}
        const final=E.resolveLegacy(current,key,choice),copies=JSON.parse(localStorage.getItem('walletRecoveryBackups')||'[]');
        copies.unshift({at:new Date().toISOString(),reason:'before-mmk-ledger-link',data:current});localStorage.setItem('walletRecoveryBackups',JSON.stringify(copies.slice(0,3)));
        WalletApp.commit(final);showToast('မြန်မာငွေစာရင်း ချိတ်ဆက်ပြီးပါပြီ');legacyList();
    }
    document.addEventListener('change',e=>{if(['mmkLegacyAction','mmkLegacyAccount'].includes(e.target.id))refreshReview();if(e.target.id==='mmkLegacyFx')refreshFee();});
    document.addEventListener('input',e=>{if(e.target.id==='mmkLegacyFee')refreshFee();});
    document.addEventListener('click',async event=>{
        const el=event.target.closest('[data-mmk-action]');if(!el)return;
        try{
            const action=el.dataset.mmkAction,id=el.dataset.id;
            if(action==='close'){modal.style.display='none';return;}
            if(action==='filter'){filter=id;return renderLedger();}
            if(action==='account'){modal.style.display='none';return openAccount(id);}
            if(action==='new-account'){modal.style.display='none';return WalletApp.openWalletTools('accounts');}
            if(action==='add'||action==='transfer')return create(action==='transfer'?'tra':'exp');
            if(action==='create-next')return entryForm(id,buildWalletData().accountRegistry.find(a=>a.id===$('mmkCreateAccount').value));
            if(action==='edit'||action==='view-linked'){
                const d=buildWalletData(),e=d.entries.find(e=>String(e.id)===id);if(!e)return;
                modal.style.display='none';if(e.typeVal==='adj')return openAccount(e.accountId);
                if(d.accountRegistry.some(a=>a.archived&&(a.id===e.accountId||a.id===e.toAccountId)))throw new Error('စာရင်းပြင်ရန် အကောင့်ဟောင်း၏ Archived ကို အရင်ဖြုတ်ပါ');
                switchMainTab('home',document.querySelector('.nav-item'));$('historySection').style.display='none';return startEdit(id);
            }
            if(action==='delete')return await delEntry(id);
            if(action==='legacy')return legacyList();
            if(action==='export')return exportData();
            if(action==='review')return review(id);
            if(action==='reopen'){WalletApp.commit(E.reopenLegacy(buildWalletData(),id));return review(id);}
            if(action==='preview')return await preview();
        }catch(e){showToast(e.message);}
    });
    window.MmkLedger={render:renderLedger,openLegacy:legacyList,review};
})();
