import { announcementFiles } from './announcement-files'
import rules from '../../cloudfunctions/fleet-config/paid-officers.json'
import type { ReviewAdapter } from './adapter'

export const REVIEW_FIXTURE_NAMES = [
  'ownership',
  'fleet-config-load',
  'fleet-full',
  'fleet-ad',
  'fleet-ad-error',
  'fleet-guest',
  'error-report-review',
  'error-report-mine',
  'report-connection',
  'notice-connection',
  'notice-public-detail',
  'error-report-retry',
  'error-report-conflict',
  'coupon-success',
  'coupon-retry',
  'coupon-known-failure',
  'coupon-unknown',
  'coupon-recovery',
  'major-event-reminder-unconfigured',
  'major-reminder-conflict',
  'announcement-reminder-recovery',
] as const
export type ReviewFixtureName = (typeof REVIEW_FIXTURE_NAMES)[number]
export interface ReviewFixtureSession {
  restore(): Promise<void>
}
export const parseReviewFixtureName = (value: string): ReviewFixtureName => {
  if (!REVIEW_FIXTURE_NAMES.includes(value as ReviewFixtureName))
    throw new Error(`不支持的離線 fixture：${value}`)
  return value as ReviewFixtureName
}

export const installReviewFixture = async (
  adapter: ReviewAdapter,
  name: ReviewFixtureName,
): Promise<ReviewFixtureSession> => {
  parseReviewFixtureName(name)
  if (!adapter.installFixture || !adapter.restoreFixture)
    throw new Error('驗收適配器不支持安全 fixture，禁止開啟目標頁')
  try {
    await adapter.installFixture(name)
  } catch (error) {
    await adapter.restoreFixture()
    throw error
  }
  return { restore: () => adapter.restoreFixture!() }
}

// 最近一套無效，讓兩個真實頁面經由登入、等待和改選恢復。只接受查詢。
// 開發工具逐項查詢真實元件，預留載入狀態的斷言與截圖時間，仍短於頁面的 15 秒上限。
const fleetLoadFixture = `
    if(!nativeApp)throw new Error('配置驗收只限已隔離的新端');
    var roster=${JSON.stringify(Object.keys(rules))};
    var stamp='2026-12-20T00:00:00Z';
    replace(wx.cloud,'callFunction',function(input){
      var data=input.data||{};
      if(input.name!=='fleet-config')return Promise.resolve(failure());
      if(data.action==='ownership' && name==='fleet-guest')return Promise.resolve(failure());
      if(data.action==='ownership' && !data.version)return Promise.resolve(success({key:'review',version:1,known:roster,owned:roster,regularExcluded:[]}));
      if(data.action==='authenticate')return Promise.resolve(name==='fleet-guest'?success({authenticated:true}):failure());
      if(data.action==='listUnclassifiedConfigs')return Promise.resolve(success([]));
      var good={configId:'available',name:'備用艦隊',scope:data.scope,version:1,updatedAt:stamp,lastUsedAt:stamp};
      var bad=Object.assign({},good,{configId:'invalid',name:'舊版配置',lastUsedAt:'2026-12-21T00:00:00Z'});
      if(data.action==='listMyConfigs')return Promise.resolve(success(name==='fleet-guest'?[good]:[good,bad]));
      if(data.action==='loadConfig' && data.configId===bad.configId)
        return new Promise(function(resolve){setTimeout(function(){resolve({result:{ok:false,code:'invalid-state',message:'配置資料無效'}});},10000);});
      if(data.action==='loadConfig' && data.configId===good.configId){
        var ships=Array.from({length:7},function(_,i){return {id:'ship-'+(i+1),label:(i+1)+'號船',mode:'auto',officerIds:[],targets:[],lockedOfficerIds:[],removedOfficerIds:[],needsReview:false};});
        if(name==='fleet-full') ships.forEach(function(ship,i){ship.officerIds=roster.slice(i*11,(i+1)*11);});
        else ships[0].officerIds=['officer_chast089','officer_chast093','officer_chast095'];
        if(data.scope==='adventure') ships[0].targets=[{id:'explore',skillId:'skill_skill200921',targetLevel:1},{id:'observe',skillId:'skill_skill200881',targetLevel:1}];
        return Promise.resolve(success(Object.assign({},good,{schemaVersion:1,createdAt:stamp,fleetState:{ships:ships,bannedOfficerIds:[]}})));
      }
      return Promise.resolve(failure());
    });
    return 'uwo-review-fixture:'+name;`

// 兩個提醒場景只操作記憶體中的版本。錯誤授權、清單及廣告全部隔離，禁止回退到真實呼叫。
const reminderVerification = `
    if(!nativeApp)throw new Error('提醒驗收必須隔離新端');
    var selected='', revision=5, cancelled=false;
    var newsPrompt=0, newsConsent=false, newsVideo=false, newsRevision=1;
    var newsTemplate='fixture-template-00000001';
    var leads=[10800,3600,600];
    function subscription(){
      var trigger=Number(selected.split(':')[2]);
      return {key:selected,version:revision,adCompleted:false,slots:leads.map(function(lead,i){
        return {leadSeconds:lead,dueAtUnixSeconds:trigger-lead,status:revision===5?'pending':i===0?'sent':revision===7?'pending':'cancelled'};
      })};
    }
    if(typeof wx.requestSubscribeMessage==='function')isolate('requestSubscribeMessage',function(input){
      if(name==='announcement-reminder-recovery' && cancelled && newsRevision===2 && input.tmplIds && input.tmplIds.length===1 && input.tmplIds[0]===newsTemplate && ++newsPrompt===2) {
        var choice={}; choice[newsTemplate]='accept'; newsConsent=true; input.success(choice); return;
      }
      input.fail({errMsg:'模擬授權失敗'});
    });
    if(typeof wx.createRewardedVideoAd==='function')isolate('createRewardedVideoAd',function(){
      var finished=null;
      return {onError:function(){},offError:function(){},onClose:function(fn){finished=fn;},offClose:function(){finished=null;},destroy:function(){finished=null;},load:function(){return Promise.resolve();},show:function(){
        if(name!=='announcement-reminder-recovery'||!newsConsent||newsVideo||!finished)return Promise.reject(new Error('禁止播放廣告'));
        newsVideo=true;return Promise.resolve().then(function(){finished({isEnded:true});});
      }};
    });
    replace(wx.cloud,'callFunction',function(input){
      var data=input.data||{}, action=data.action;
      var response=failure();
      if(name==='major-reminder-conflict' && input.name==='major-event-reminder'){
        if(action==='getBatchConfig') response=success({enabled:true,reason:null,adUnitId:'',templates:leads.map(function(lead){return {leadSeconds:lead,templateId:'fixture-'+lead,title:'模擬時點'+lead};})});
        if(action==='list'){
          if(data.key&&!selected)selected=data.key;
          response=success({subscriptions:selected?[subscription()]:[],coverage:{historyComplete:false,available:true}});
        }
        if(action==='cancel' && selected && data.key===selected && data.expectedVersion===revision){
          if(revision===5){revision=7;response=failure('version-conflict');}
          else if(revision===7){revision=8;response=success({subscription:subscription()});}
        }
      }
      if(name==='announcement-reminder-recovery'){
        if(input.name==='game-announcements' && action==='list'){
          var items=Array.from({length:20},function(_,i){return {id:'17968853704280288'+(99-i),title:'維護公告 '+(i+1),publishedAt:1796798400000-60000*i};});
          response=success({items:items,nextCursor:null});
        }
        if(input.name==='game-announcement-subscriptions'){
          var applied=false;
          if(action==='cancel' && data.revision===newsRevision && (newsRevision===1||newsRevision===3)){
            newsRevision++; cancelled=true; applied=true;
          }
          if(action==='subscribe' && newsConsent && newsVideo && newsRevision===2 && data.revision===newsRevision && data.templateId===newsTemplate && data.includeUpdates===true){
            newsRevision++; newsConsent=false; applied=true;
          }
          if(action==='status'||applied)response=success({templateId:cancelled?newsTemplate:'',state:newsRevision%2?'pending':'idle',revision:newsRevision,includeUpdates:newsRevision===3});
        }
      }
      return Promise.resolve(response);
    });
    return 'uwo-review-fixture:'+name;`

// 僅固定工具源碼可送入 evaluate；場景不得提供腳本或檔案路徑。
export const fixtureInstallSource = (name: ReviewFixtureName): string => {
  parseReviewFixtureName(name)
  // 公告資料使用固定靜態檔案替身，制碼與訂閱均隔離。
  return `function () {
    var name = '${name}';
    var nativeApp = typeof wx.getAccountInfoSync === 'function' && wx.getAccountInfoSync().miniProgram.appId === 'wxd0bc7afdc9cd334a';
    if(!nativeApp&&['fleet-full','fleet-guest','fleet-ad','fleet-ad-error','coupon-retry','error-report-conflict','error-report-retry','coupon-recovery','notice-connection','report-connection','notice-public-detail'].indexOf(name)>=0)throw new Error('此驗收僅限隔離的新端');
    if (nativeApp && name !== 'ownership' && (!wx.cloud || typeof wx.cloud.init !== 'function')) throw new Error('共享連線尚未支援安全 fixture，禁止開啟目標頁');
    if (!wx.cloud || typeof wx.cloud.callFunction !== 'function') throw new Error('缺少可替代的 cloud API');
    if (wx.__uwoReviewFixture) throw new Error('前次 fixture 尚未恢復');
    var newsSnapshot=null;
    var articleSource = name==='notice-public-detail';
    var saved = [], wrappers = [];
    var marker = { name: name, saved: saved, wrappers: wrappers };
    wx.__uwoReviewFixture = marker;
    if (wx.__uwoReviewFixture !== marker) throw new Error('fixture marker 安裝失敗');
    function replace(target, key, fn) {
      if(key==='callFunction' && typeof newsSnapshot==='function'){
        var other=fn;
        fn=function(input){
          if(input && input.name==='game-announcements' && input.data && input.data.action==='snapshot')return Promise.resolve(newsSnapshot(input.data.file));
          return other(input);
        };
      }
      if(nativeApp&&target===wx){isolate(key,fn);return;} saved.push([target, key, target[key]]); target[key] = fn; wrappers.push([target, key, fn]); if (target[key] !== fn) throw new Error('fixture API 安裝失敗'); }
    function clone(value) { return JSON.parse(JSON.stringify(value)); }
    function isolate(key, value){
      var desc=Object.getOwnPropertyDescriptor(wx,key);
      if (!desc || !desc.configurable) throw new Error('共享連線不能隔離 '+key);
      marker.descriptors.push([key,desc]);
      var served=false;
      Object.defineProperty(wx,key,{configurable:true,get:function(){served=true;return value;}});
      var exposed=wx[key];
      if(!served || (key==='cloud'?exposed!==value:typeof exposed!=='function'))throw new Error('共享連線隔離失敗 '+key);
    }
    marker.descriptors=[];
    if(nativeApp && name!=='ownership'){
      var ram=Object.create(null);
      isolate('cloud',{init:function(){},callFunction:failure,uploadFile:failure,getTempFileURL:failure});
      isolate('getStorageSync',function(key){return ram[key];});
      isolate('setStorageSync',function(key,value){ram[key]=clone(value);});
      ram.__uwo_probe__='fixture-isolated';
      if(wx.getStorageSync('__uwo_probe__')!=='fixture-isolated')throw new Error('未隔離快取');
      delete ram.__uwo_probe__;
      if(typeof wx.removeStorageSync==='function')isolate('removeStorageSync',function(key){delete ram[key];});
      if(typeof wx.getStorageInfoSync==='function')isolate('getStorageInfoSync',function(){return {keys:Object.keys(ram),currentSize:0,limitSize:0};});
      if(typeof wx.chooseMedia==='function')isolate('chooseMedia',function(){throw new Error('禁止真實選圖');});
      if(typeof wx.requestSubscribeMessage==='function')isolate('requestSubscribeMessage',function(){throw new Error('禁止真實授權');});
      if(typeof wx.createRewardedVideoAd==='function')isolate('createRewardedVideoAd',function(){
        var fleetAd=name==='fleet-ad'||name==='fleet-ad-error';
        if(name.indexOf('coupon-')!==0 && !fleetAd)throw new Error('禁止真實廣告');
        if((name==='coupon-retry'||fleetAd)&&marker.watched)throw new Error('重複要求廣告');
        marker.watched=true;
        var close=null, error=null;
        return {
          onError:function(fn){error=fn;},offError:function(){error=null;},
          onClose:function(fn){close=fn;},offClose:function(){close=null;},
          destroy:function(){close=null;error=null;},load:function(){return Promise.resolve();},
          show:function(){
            if(name==='fleet-ad-error'){
              var failure={errCode:1004};
              if(error)error(failure);
              return Promise.reject(failure);
            }
            return Promise.resolve().then(function(){if(close)close({isEnded:true});});
          }
        };
      });
    }
    ${['notice-connection', 'notice-public-detail', 'announcement-reminder-recovery'].includes(name) ? announcementFiles : ''}
    ${name === 'major-reminder-conflict' || name === 'announcement-reminder-recovery' ? reminderVerification : ''}
    ${name.startsWith('fleet-') ? fleetLoadFixture : ''}if(name==='ownership'){
      var ids=${name === 'ownership' ? JSON.stringify(Object.keys(rules)) : '[]'}, value={key:'review',version:1,known:ids,owned:ids,regularExcluded:[]}, memo=null;
      var get=wx.getStorageSync, set=wx.setStorageSync;
      marker.read=Object.getOwnPropertyDescriptor(wx,'getStorageSync');
      marker.write=Object.getOwnPropertyDescriptor(wx,'setStorageSync');
      var probe='__ownership_review_probe__',credits=10;
      var operations=Object.create(null);
      function isCreditMarker(k){return String(k).indexOf('uwo-operation-marker-v1-fleet-')===0;}
      function isRosterDraft(k){return String(k).indexOf('fleet-ownership-manual-v2:')===0;}
      if(typeof wx.removeStorageSync==='function')isolate('removeStorageSync',function(k){if(isCreditMarker(k))delete operations[k];});
      Object.defineProperty(wx,'getStorageSync',{configurable:true,value:function(k){if(isCreditMarker(k)||isRosterDraft(k))return operations[k];if(k==='fleet_calculations_v1')return credits;return String(k).indexOf('fleet-exit-draft-v1-')===0?undefined:k===probe?probe:k==='fleet-ownership-v1'?clone(memo):String(k).indexOf('fleet-ownership-v1:')===0?undefined:get.call(wx,k);}});
      Object.defineProperty(wx,'setStorageSync',{configurable:true,value:function(k,v){if(isCreditMarker(k)||isRosterDraft(k)){operations[k]=clone(v);return;}if(k==='fleet_calculations_v1'){credits=v;return;}if(String(k).indexOf('fleet-exit-draft-v1-')===0)return;if(k==='fleet-ownership-v1')memo=clone(v);else if(String(k).indexOf('fleet-ownership-v1:')===0)throw new Error('禁止觸碰其他名單');else set.call(wx,k,v);}});
      if(wx.getStorageSync(probe)!==probe)throw new Error('未隔離快取');
      marker.cloud=Object.getOwnPropertyDescriptor(wx,'cloud');
      var fake={init:function(){},callFunction:function(input){
        if(input.name!=='fleet-config'||input.data.action!=='ownership')return Promise.reject(new Error('驗收禁止其他雲端呼叫'));
        if(input.data.version){value.owned=input.data.owned;value.regularExcluded=input.data.regularExcluded||value.regularExcluded;value.version++;}
        return Promise.resolve({result:{ok:true,data:clone(value)}});
      }};
      Object.defineProperty(wx,'cloud',{configurable:true,value:fake});
      if(wx.cloud!==fake)throw new Error('未隔離雲端');
      return 'uwo-review-fixture:'+name;
    }
    if (articleSource) {
      replace(wx.cloud,'callFunction',function(input){
        var data=input.data||{};

        if(input.name==='game-announcement-subscriptions' && data.action==='status')
          return Promise.resolve(success({templateId:'fixture-template-00000001',state:'idle',revision:1}));
        return Promise.resolve(failure('CODE_UNAVAILABLE'));
      });
      replace(wx.cloud,'uploadFile',function(){return Promise.reject(new Error('禁止上傳'));});
      return 'uwo-review-fixture:'+name;
    }
    var at = '2026-10-01T00:00:00.000Z';
    var report = { reportId: 'fixture-report-1', officerId: 'officer_chast089', errorTypes: ['text'], description: '原始描述：航海士資料需核對', suggestedCorrection: '請核對文字', sourceUrl: 'https://example.invalid/original', screenshotFileIds: ['/assets/ui/share-action-icon.png'], supplement: '原始補充', status: name === 'error-report-mine' ? 'needsInfo' : 'pending', reviewReply: name==='error-report-mine'?'請補充來源':null, fixedDatasetVersion: null, supplements: [{ text: '第一次補充', sourceUrl: 'https://example.invalid/first', screenshotFileIds: ['/assets/ui/config-paper-texture.png'], createdAt: at }, { text: '', sourceUrl: 'https://example.invalid/second', screenshotFileIds: [], createdAt: at }, { text: '', sourceUrl: '', screenshotFileIds: ['/assets/ui/share-action-icon.png'], createdAt: at }, { text: '', sourceUrl: '', screenshotFileIds: [], createdAt: at }], history: [{ action: 'createReport', reason: null, actorRole: 'owner', at: at, revision: 1 }, { action: 'requestReportInfo', reason: '請補充來源', actorRole: 'admin', at: at, revision: 2 }], revision: 2, createdAt: at, updatedAt: at };
    if(name==='error-report-retry'){ report.status='needsInfo';report.reviewReply='請補上兩張截圖'; }
    if(name==='error-report-conflict'){report.status='needsInfo';report.supplements=[];report.screenshotFileIds=[];report.sourceUrl='';}
    var listAttempts=0;
    var secondReport=Object.assign({},report,{reportId:'fixture-report-2',status:'fixed',reviewReply:'已修正'});
    function reportSummary(row){return {reportId:row.reportId,officerId:row.officerId,status:row.status,revision:row.revision,updatedAt:row.updatedAt,createdAt:row.createdAt,errorTypes:row.errorTypes};}
    function failure(code) { return { result: { ok: false, code: code || 'unknown-action', message: '離線驗收不支持此操作' } }; }
    function success(value) { return { result: { ok: true, data: clone(value) } }; }
    replace(wx.cloud, 'callFunction', function(input) {
      input = input || {}; var data = input.data || {}; var action = data.action; var response;
      ${name === 'notice-connection' ? "if(input.name==='game-announcement-subscriptions' && action==='status')return Promise.resolve(success({templateId:'',state:'idle',revision:0}));" : ''}if(name==='notice-connection' && input.name==='game-announcements' && action==='list'){
        if(listAttempts++===0)return Promise.reject(new Error('離線驗收中斷'));
        response=success({items:[{id:'1796885370428028800',title:'維護公告',publishedAt:1796798400000}],nextCursor:null});
      } else if(name==='report-connection' && input.name==='officer-maintenance'){
        response=failure();
        if(action==='pageMyReports' && listAttempts++===0)return Promise.reject(new Error('離線驗收中斷'));
        if(action==='pageMyReports')response=success({items:[reportSummary(report)],nextCursor:null});
        if(action==='getMyReport' && data.reportId===report.reportId)response=success(report);
      } else if (input.name === 'major-event-reminder' && name === 'major-event-reminder-unconfigured') {
        response = action === 'getBatchConfig' ? success({ enabled: false, reason: '尚未配置有效的微信訂閱消息模板', templates: [], adUnitId: 'adunit-accfb914625e0bc7' }) : action === 'getConfig' ? success({ enabled: false, reason: '尚未配置有效的微信訂閱消息模板', templateId: '', adUnitId: 'adunit-accfb914625e0bc7' }) : action === 'list' ? success({ subscriptions: [] }) : { result: { ok: false, code: 'disabled', message: '尚未配置有效的微信訂閱消息模板' } };
      } else if (input.name === 'coupon-redemption' && name === 'coupon-retry') {
        response=failure();
        if(action==='redeemBatch' && data.players.length===2 && data.players[0].userNo==='fixture-user-a' && data.players[1].userNo==='fixture-user-b'){
          response=success([{code:'retry-later',message:'官方服務暫時不可用，請稍後再試。'},{code:'rate-limited',message:'請稍候再試。'}]);
        }else if(!action && data.userNo==='fixture-user-b')response=success({code:'success',message:'兌換成功'});
      } else if (input.name === 'coupon-redemption' && name.indexOf('coupon-') === 0) {
        response = name === 'coupon-success' ? success({ code: 'success', message: '兌換成功' }) : name === 'coupon-known-failure' ? { result: { ok: false, code: 'coupon-used', message: '此兌換碼已使用' } } : { result: { ok: false, code: 'unknown', message: '結果未確認，請先到官方頁面確認再嘗試。' } };
      } else if (input.name === 'fleet-config' && action === 'authenticate') response = success({ authenticated: true });
      else if (input.name === 'officer-custom' && action === 'getAdminStatus') response = success({ isAdmin: name === 'error-report-review' });
      else if (input.name === 'officer-maintenance' && name.indexOf('error-report-') === 0) {
        if(action==='countPendingReports')response=success({count:name==='error-report-retry'||name==='error-report-conflict'?101:1});
        else if(action==='pageMyReports')response=success({items:[reportSummary(data.cursor?secondReport:report)],nextCursor:name==='error-report-retry'&&!data.cursor?'page-two':null});
        else if(action==='pageReportsForAdmin')response=success({items:data.status===report.status?[reportSummary(report)]:[],nextCursor:null});
        else if(action==='getReportForAdmin'||action==='getMyReport')response=data.reportId===report.reportId?success(report):data.reportId===secondReport.reportId?success(secondReport):failure('not-found');
        else if (action === 'listMyReports') response = success([report]);
        else if (action === 'listReportsForAdmin') response = success(data.status === report.status ? [report] : []);
        else if(action==='prepareReportScreenshot')response=success({cloudPath:'officer-error-reports/'+data.nonce+data.nonce+'-'+data.index+'.'+data.suffix,fileID:null});
        else if (action === 'createReport') { report = Object.assign({}, report, data, { reportId: 'fixture-report-1', status: 'pending' }); response = success(report); }
        else if (['appendReportSupplement', 'requestReportInfo', 'acceptReport', 'rejectReport', 'markReportFixed'].indexOf(action) >= 0) {
          if (data.reportId !== report.reportId) response = failure('not-found');
          else if (name==='error-report-conflict' && action==='requestReportInfo' && report.revision===2){
            report.reviewReply='管理員乙已回覆，請補充來源。';report.revision=3;report.updatedAt='2026-10-02T00:00:00.000Z';response=failure('conflict');
          }
          else if (data.revision !== report.revision) response = failure('conflict');
          else {
            if (action === 'appendReportSupplement') { report.status = 'pending'; report.supplements.push({ text: data.text || '', sourceUrl: data.sourceUrl || '', screenshotFileIds: data.screenshotFileIds || [], createdAt: at }); }
            else { report.status = { requestReportInfo: 'needsInfo', acceptReport: 'accepted', rejectReport: 'rejected', markReportFixed: 'fixed' }[action]; report.reviewReply = data.reply || ''; if (action === 'markReportFixed') report.fixedDatasetVersion = data.datasetVersion; }
            report.revision++; report.history.push({ action: action === 'appendReportSupplement'?'supplemented':action, reason: data.reply || null, actorRole: action === 'appendReportSupplement' ? 'owner' : 'admin', at: at, revision: report.revision-1 }); response = success(report);
          }
        } else response = failure();
      } else response = failure();
      if (input.success) input.success(response); if (input.complete) input.complete(response); return Promise.resolve(response);
    });
    var attempts=Object.create(null);
    replace(wx.cloud, 'uploadFile', function(input) {
      if(name==='error-report-retry'){
        var path=input.filePath;
        attempts[path]=(attempts[path]||0)+1;
        if((path==='/assets/ui/share-action-icon.png' && attempts[path]===1)||(path==='/assets/ui/config-paper-texture.png' && attempts[path]===2))return Promise.resolve({fileID:path});
        return Promise.reject(new Error('模擬截圖中斷或重複上傳'));
      }
      return Promise.resolve({ fileID: '/assets/ui/share-action-icon.png' });
    });
    replace(wx.cloud, 'getTempFileURL', function(input) { return Promise.resolve({ fileList: (input.fileList || []).map(function(file) { return { fileID: typeof file === 'string' ? file : file.fileID, tempFileURL: '/assets/ui/share-action-icon.png', status: 0 }; }) }); });
    if (name.indexOf('error-report-') === 0 && typeof wx.chooseMedia === 'function') replace(wx, 'chooseMedia', function(input) { var result = { tempFiles: [{ tempFilePath: '/assets/ui/share-action-icon.png', size: 1, fileType: 'image' }], type: 'image' }; if(name==='error-report-retry')result.tempFiles.push({tempFilePath:'/assets/ui/config-paper-texture.png',size:1,fileType:'image'}); if (input.success) input.success(result); if (input.complete) input.complete(result); return Promise.resolve(result); });
    if (name === 'major-event-reminder-unconfigured') {
      var reminderRead = wx.getStorageSync, reminderWrite = wx.setStorageSync, reminderOperation = null;
      replace(wx, 'getStorageSync', function(key) { return key === 'major_event_reminder_operation_v1' ? clone(reminderOperation) : reminderRead.call(wx, key); });
      replace(wx, 'setStorageSync', function(key, value) { if (key === 'major_event_reminder_operation_v1') reminderOperation = clone(value); else return reminderWrite.call(wx, key, value); });
    }
    if (name.indexOf('coupon-') === 0) {
      var originalRead = wx.getStorageSync;
      var store = { activeProfileId: 'fixture-player-a', profiles: [{ id: 'fixture-player-a', name: '測試玩家 A', gameServerId: 'UWOGL-JP-02', userNo: 'fixture-user-a' }, { id: 'fixture-player-b', name: '測試玩家 B', gameServerId: 'UWOGL-JP-03', userNo: 'fixture-user-b' }] };
      if(name==='coupon-recovery')store.profiles[1].gameServerId='retired';
      var writeRam=wx.setStorageSync;
      replace(wx, 'getStorageSync', function(key) { return key === 'coupon_profiles_v1' ? clone(store) : originalRead.call(wx, key); });
      replace(wx, 'setStorageSync', function(key, value) { if (key === 'coupon_profiles_v1') store = clone(value); else if(nativeApp && (/^coupon_profiles_v1_backup_|^uwo-operation-marker-v1-coupon-/.test(key))) writeRam.call(wx,key,value); else throw new Error('離線驗收禁止寫入其他 storage'); });
    }
    return wrappers.every(function(item) { return item[0][item[1]] === item[2]; }) ? 'uwo-review-fixture:' + name : null;
  }`
}

export const fixtureRestoreSource = `function () {
  var marker = wx.__uwoReviewFixture;
  if (!marker) return 'uwo-review-fixture:restored';
  if(marker.read)Object.defineProperty(wx,'getStorageSync',marker.read);
  if(marker.write)Object.defineProperty(wx,'setStorageSync',marker.write);
  if(marker.cloud)Object.defineProperty(wx,'cloud',marker.cloud);
  marker.saved.slice().reverse().forEach(function(item) { item[0][item[1]] = item[2]; });
  if (!marker.saved.every(function(item) { return item[0][item[1]] === item[2]; })) throw new Error('fixture API 恢復失敗');
  (marker.descriptors||[]).slice().reverse().forEach(function(item){
    Object.defineProperty(wx,item[0],item[1]);
    var restored=Object.getOwnPropertyDescriptor(wx,item[0]);
    if(!restored||restored.get!==item[1].get||restored.value!==item[1].value)throw new Error('原生 API 恢復失敗');
  });
  delete wx.__uwoReviewFixture;
  if (wx.__uwoReviewFixture) throw new Error('fixture marker 恢復失敗');
  return 'uwo-review-fixture:restored';
}`

export const createFixtureLifecycle = (evaluate: (source: string) => Promise<unknown>) => {
  let active = false
  const restoreFixture = async (): Promise<void> => {
    if (!active) return
    if ((await evaluate(fixtureRestoreSource)) !== 'uwo-review-fixture:restored')
      throw new Error('fixture 恢復 marker 無效')
    active = false
  }
  return {
    async installFixture(name: ReviewFixtureName) {
      await restoreFixture()
      active = true
      try {
        if ((await evaluate(fixtureInstallSource(name))) !== `uwo-review-fixture:${name}`)
          throw new Error('fixture 安裝 marker 無效，禁止開啟目標頁')
      } catch (error) {
        await restoreFixture()
        throw error
      }
    },
    restoreFixture,
  }
}
