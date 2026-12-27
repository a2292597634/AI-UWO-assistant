// 僅供開發者工具。用固定公開圖片和合成的測試文字驗收，不要求雲端已完成切換。
export const announcementFiles = String.raw`
    if(!nativeApp)throw new Error('請使用隔離的新端');
    var newsRoot='https://uwo-staging-d4guwh8hyd3932655.storage.tcloudbase.com/announcements/v1/';
    var version='a'.repeat(64), revisionId='b'.repeat(64), newsAttempts=0;
    var news=Array.from({length:20},function(_,i){
      var key=i===0?'1796885370428028800':i===1?'1761810727906002495':'17968853704280288'+(99-i);
      return {id:key,title:name==='notice-connection'?'維護公告':i===0?'12月11日（週五）臨時維護公告':i===1?'活動時程與獎勵一覽':'遊戲公告 '+(i+1),
        publishedAt:1796886000000-i*86400000,contentRevision:revisionId,
        updatedAt:i===0&&name!=='notice-connection'?1796889600000:undefined};
    });
    var textNode=function(text){return {type:'text',text:text};};
    var p=function(text){return {name:'p',children:[textNode(text)]};};
    var table={name:'table',children:[{name:'tr',children:['活動','開始時間','結束時間','第一階段','第二階段','第三階段','獎勵','說明'].map(function(s){return {name:'th',children:[textNode(s)]};})}]};
    var sample=[{name:'img',attrs:{src:'https://static-bbs.line.games/qa/floor/bbs/article/20261210/article_1796883658720_eHseXnf.png',alt:'公告插圖'}},
      p('各位提督您好。'),p('維護時間已更新，請在維護開始前安全停靠港口。'),
      p('此頁為模擬器驗收範例。以下時間僅供版面核對。'),
      p('維護時程'),p('12 月 11 日 14:00 至 16:00（UTC+9）'),
      p('維護期間將暫停登入。完成後請重新啟動遊戲。'),p('注意事項'),
      p('如有調整，請以最新公告為準。'),p('若已進入遊戲，請提前結束戰鬥並確認艦隊狀態。'),
      p('感謝各位提督的耐心等候。')];
    isolate('request',function(input){
      var url=input.url||'';
      if(input.method!=='GET'||url.indexOf(newsRoot)!==0)return input.fail({});
      var path=url.slice(newsRoot.length), value;
      if(/^version\.json\?t=\d+$/.test(path)){
        if(name==='notice-connection'&&newsAttempts++===0)return input.fail({});
        value={schema:1,current:version,previous:null,at:1796889600000,withdrawn:[]};
      }else if(path==='list-'+version+'.json')value={version:version,items:news};
      else if(path==='search-'+version+'.json')value={version:version,items:news.map(function(row){return {id:row.id,text:row.title};})};
      else {
        var item=news.find(function(row){return path==='articles/'+row.id+'-'+revisionId+'.json';});
        if(item)value=Object.assign({},item,{body:item.id==='1761810727906002495'?[table]:sample});
      }
      if(!value)return input.fail({});
      input.success({statusCode:200,data:clone(value)});
    });
`
