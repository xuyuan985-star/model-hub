// Offline tests for the public feed. No keys, network, app storage or translation models needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseFeed, parseXSyndication, imageUrl, articleImage, combineNews, needsTranslation } from './build-news.mjs';

const now = Date.UTC(2026, 11, 27);
const url = 'https://www.ithome.com/1/047/123.htm';
const image = 'https://img.ithome.com/newsuploadfiles/2026/12/story.jpg';
const story = {id:'article',cat:'model',url,title:'New model',summary:'A short report.',lang:'en',at:now};

test('RSS and Atom extract publisher photos, including escaped and lazy images',()=>{
  const feed = {name:'IT之家',cat:'industry',lang:'zh'};
  const item = parseFeed('<item><title>新模型</title><link>'+url+'</link><description>&lt;img src="'+image+'"&gt;介绍</description></item>',feed)[0];
  assert.equal(item.image,image);
  assert.equal(item.summary,'介绍');
  assert.equal(articleImage(url,'<img src="/blank.png" data-original="'+image+'">'),image);
  const thumb='https://lh3.googleusercontent.com/feature=w528';
  const atom = '<entry><title>Research</title><link href="https://deepmind.google/blog/post/"/><media:thumbnail url="'+thumb+'"/></entry>';
  assert.equal(parseFeed(atom,{name:'DeepMind',cat:'model',lang:'en'})[0].image,thumb);
  assert.equal(articleImage('https://www.qbitai.com/post','<meta property="og:image" content="https://www.qbitai.com/wp-content/uploads/imgs/qbitai-logo-1.png"><img src="https://i.qbitai.com/wp-content/uploads/2026/12/news.webp">'),
    'https://i.qbitai.com/wp-content/uploads/2026/12/news.webp');
});

test('skip untrusted images without dropping text',()=>{
  for (const value of ['data:image/svg+xml,abc','file:///external','http://img.ithome.com/newsuploadfiles/news.jpg',
    'https://img.ithome.com:404/newsuploadfiles/a.png','https://fake@img.ithome.com/newsuploadfiles/a.jpg',
    'https://img.ithome.com.other.invalid/x.jpg','https://img.ithome.com/newsuploadfiles/foo.svg',
    'https://img.ithome.com/pixel.gif','https://cdn.openai.com/foo.jpg']) {
    assert.equal(imageUrl(url,value),'');
  }
  assert.equal(imageUrl('https://example.org/article',image),'');
  const output = combineNews([], [{...story,image:'https://example.org/photo.png'}], now);
  assert.equal(output.length,1);
  assert.equal(output[0].image,undefined);
  assert.equal(output[0].titleEn,story.title);
  assert.equal(needsTranslation(output[0]),true);
});

test('retire issue pins and stale articles, sort by date and preserve both languages for unchanged articles',()=>{
  const old = {...story,titleZh:'新模型',summaryZh:'简短介绍',titleEn:'Edited headline',summaryEn:'Edited report.',image};
  const zh = {...story,id:'zh',lang:'zh',title:'公开新模型',summary:'中文摘要',url:url+'?zh',at:now-100,urgent:true};
  const rows = combineNews([old,zh,{...story,id:'iss_2'},{...story,id:'cat',cat:'pin'},
    {...story,id:'pin',pin:true},{...story,id:'old',at:now-15*86400000}],
    [story,{...story,id:'x_bad',kind:'x',title:'Pinned: model'}],now);
  assert.deepEqual(rows.map(x=>x.id),['article','zh']);
  assert.ok(rows.every(x=>!('pin' in x || 'urgent' in x)));
  assert.equal(rows[0].titleZh,old.titleZh);
  assert.equal(rows[0].titleEn,old.titleEn);
  assert.equal(rows[0].image,image);
  assert.equal(rows[1].summaryZh,zh.summary);
  assert.ok(!needsTranslation(rows[0]) && needsTranslation(rows[1]));
  for(const change of [{title:'Changed'}, {summary:'Changed'}, {url:url+'?new'}]) {
    const updated=combineNews([old],[{...story,...change}],now)[0];
    assert.equal(updated.titleZh,undefined);
    assert.ok(needsTranslation(updated));
  }
});

test('X media is tied to the original post and long text continues in the summary',()=>{
  const media_url_https='https://pbs.twimg.com/media/example.jpg';
  const tweet={id_str:'123456789',full_text:'A new model '.repeat(10).trim(),extended_entities:{media:[{media_url_https}]}};
  const data={props:{pageProps:{timeline:{entries:[{content:{tweet}}]}}}};
  const [x]=parseXSyndication('<script id="__NEXT_DATA__">'+JSON.stringify(data)+'</script>',{handle:'OpenAI',name:'OpenAI'});
  assert.equal(x.image,media_url_https+'?name=small');
  assert.equal(x.title+' '+x.summary,tweet.full_text);
  const clipped={...x,at:now,title:tweet.full_text.slice(0,80),summary:'',titleZh:'人工校订',summaryZh:'模型更新'};
  const [current]=combineNews([clipped],[{...x,at:now}],now);
  assert.equal(current.titleZh,'人工校订');
  assert.equal(current.summaryZh,'模型更新');
  assert.equal(current.summary,x.summary);
});

test('local fallback fills only missing fields and keeps reviewed translations when a model fails',()=>{
  const script = fileURLToPath(new URL('./news-bilingual.py',import.meta.url));
  const test = [
    'import sys,runpy',
    'fill = runpy.run_path(sys.argv[1])["fill"]',
    'rows=[dict(cat="x",lang="en",title="news",titleZh="reviewed",summary="short"),dict(cat="tool",lang="zh",title="test"),dict(cat="custom",lang="en",title="private")]',
    'seen=[]',
    'def local(direction,texts):',
    '    seen.append((direction,texts))',
    '    if direction=="zh_en": raise OSError()',
    '    return ["\\u7b80\\u4ecb"]',
    'fill(rows,local)',
    'assert seen==[("en_zh",["short"]),("zh_en",["test"])]',
    'assert rows[0]["summaryZh"]=="\\u7b80\\u4ecb" and rows[0]["titleZh"]=="reviewed"',
    'assert "titleEn" not in rows[1] and "titleZh" not in rows[2]',
  ].join('\n');
  execFileSync(process.env.PYTHON || 'python',['-B','-c',test,script]);
});

test('local translation skips source links, preserves product names and keeps full sentences',()=>{
  const script = fileURLToPath(new URL('./news-bilingual.py',import.meta.url));
  const test = [
    'import sys,runpy',
    'fill=runpy.run_path(sys.argv[1])["fill"]',
    'intro="据报道，团队宣布了一项人工智能产品更新，未来几天内将陆续面向所有用户开放。"',
    'rows=[dict(cat="x",lang="en",title="Gemini update",summary="A launch — https://example.org/a"),',
    '      dict(cat="model",lang="zh",summary=intro+"新"*160),',
    '      dict(cat="x",lang="en",title="A constellation",summary="https://example.org")]',
    'def local(direction,texts):',
    '    if direction=="zh_en":',
    '        assert texts==[intro]',
    '        return ["A new product is rolling out."]',
    '    assert texts==["Gemini update","A launch","A constellation"]',
    '    return ["双子座更新","新品发布","双子座"]',
    'fill(rows,local)',
    'assert rows[0]["titleZh"]=="Gemini更新" and rows[0]["summaryZh"]=="新品发布"',
    'assert rows[0]["summary"].endswith("https://example.org/a")',
    'assert rows[1]["summaryEn"]=="A new product is rolling out."',
    'assert rows[2]["titleZh"]=="双子座" and "summaryZh" not in rows[2]',
  ].join('\n');
  execFileSync(process.env.PYTHON || 'python',['-B','-X','utf8','-c',test,script]);
});

test('packaged snapshot has no pins, duplicate IDs or untrusted photo URLs',()=>{
  const {data:{items,meta}} = JSON.parse(readFileSync(new URL('../web/seed/news.json',import.meta.url),'utf8'));
  assert.equal(meta.schema,2);
  assert.ok(items.length>0 && items.length<=80);
  assert.equal(new Set(items.map(x=>x.id)).size,items.length);
  assert.equal(meta.images,items.filter(x=>x.image).length);
  assert.equal(meta.bilingual,items.filter(x=>!needsTranslation(x)).length);
  assert.ok(items.every(x=>!x.pin && !x.urgent && !x.id.startsWith('iss_') && x.cat!=='pin'));
  assert.ok(items.every(x=>!x.image || imageUrl(x.url,x.image)===x.image));
  assert.ok(items.every((x,i)=>!i || x.at<=items[i-1].at));
});
