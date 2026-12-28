/* Local workshop actions. The preview stays in this WebView until the user inserts or copies it. */
(function(w){
  'use strict';
  function table(input){
    var raw=input.trimEnd().replace(/\r\n?/g,'\n'), delim=raw.split('\n')[0].includes('\t')?'\t':',';
    var rows=[], row=[], cell='', quoted=false;
    function push(){
      row.push(cell.trim().replace(/\\/g,'\\\\').replace(/\|/g,'\\|').replace(/\n/g,'<br>'));
      cell='';
    }
    for(var i=0;i<raw.length;i++){
      var ch=raw[i];
      if(ch==='"' && (quoted||!cell)){
        if(quoted && raw[i+1]==='"'){cell+='"';i++;}
        else quoted=!quoted;
      }else if(!quoted && ch===delim)push();
      else if(!quoted && ch==='\n'){push();rows.push(row);row=[];}
      else cell+=ch;
    }
    if(quoted)throw new Error('引号未闭合，请检查表格内容');
    push();rows.push(row);
    var cols=rows[0].length;
    if(cols<2||rows.some(function(r){return r.length!==cols;}))throw new Error('请粘贴列数一致的表格，使用逗号或制表符分列');
    rows.splice(1,0,Array(cols).fill('---'));
    return rows.map(function(r){return '| '+r.join(' | ')+' |';}).join('\n');
  }
  function clean(text){
    return Array.from(new Set(text.split(/\r\n?|\n/).map(function(s){return s.trim();}).filter(Boolean))).join('\n');
  }
  function timestamp(text){
    var s=text.trim(),date;
    if(/^\d{10}$|^\d{13}$/.test(s))date=new Date(+s*(s.length===10?1000:1));
    else{
      var m=/^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d)(?::(\d\d))?)?$/.exec(s);
      if(m){
        date=new Date(s.length===10?s+'T00:00:00':s.replace(' ','T'));
        if(!isFinite(date.getTime()) || date.getFullYear()!==+m[1] || date.getMonth()+1!==+m[2] || date.getDate()!==+m[3] ||
            date.getHours()!==+(m[4]||0))date=null;
      }
    }
    if(!date)throw new Error('请输入 10 位秒数、13 位毫秒数或示例格式的日期');
    var en=w.I18n&&w.I18n.lang()==='en';
    return [(en?'Local ':'本地时间 ')+date.toLocaleString(), 'UTC '+date.toISOString(),
      Math.floor(date.getTime()/1000)+' s',date.getTime()+' ms'].join('\n');
  }
  w.WorkQuick=[
    {key:'table',label:'表格转换',hint:'粘贴 Excel 表格或 CSV，转换为 Markdown 表格。第一行作为表头。',sample:'项目,进度,负责人\n原型,100%,小林\n测试,75%,小张',mark:'▦',run:table},
    {key:'clean',label:'文本去重',hint:'去掉空行和首尾空格，保留每一行第一次出现的位置。',sample:'  苹果\n香蕉\n\n苹果\n橙子',mark:'≡',run:clean},
    {key:'time',label:'时间戳',hint:'输入秒、毫秒或本地日期，查看对应的本地时间和 UTC。',sample:'2026-12-27 12:30:00',mark:'◷',run:timestamp}
  ];
})(window);
