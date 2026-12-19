import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const load = (path) => readFile(resolve(root, path), 'utf8');
const esc = (text) => String(text).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const manifest = JSON.parse(await load('diary/entries.json'));
const datePattern = /^\d{4}-\d{2}-\d{2}$/u;
const permalink = /^https:\/\/www\.threads\.com\/@makinomoka_moupworld\/post\/[A-Za-z0-9_-]+$/u;
if (!Array.isArray(manifest) || !manifest.length || new Set(manifest.map((item) => item.date)).size !== manifest.length) {
  throw new Error('Diary manifest must have unique dates');
}
const historical = JSON.parse(await load('diary/historical-timelines.json'));
for (const [date,rows] of Object.entries(historical)) {
  if (!manifest.some((item) => item.date===date) || !Array.isArray(rows) || !rows.length || rows.some((row,i) =>
    !row || !/^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(row.time) || typeof row.place!=='string' || !row.place.trim() ||
    typeof row.event!=='string' || !row.event.trim() || (i>0 && row.time<=rows[i-1].time))) throw new Error('Invalid historical diary timeline: '+date);
}
// Keep curated historical entries and art metadata, and discover newly registered sources.
const registered = new Map(manifest.map((item) => [item.date, item]));
for (const file of await readdir(resolve(root,'content/diary'),{withFileTypes:true})) {
  if (!file.isFile() || !file.name.endsWith('.md')) continue;
  const date = file.name.slice(0,-3);
  if (!datePattern.test(date) || registered.has(date)) continue;
  const raw = (await load('content/diary/'+file.name)).replaceAll('\r\n','\n');
  const sections = raw.split(/^## /mu);
  const header = sections[0];
  const status = header.match(/^[-*] `status`: `([^`]+)`[ \t]*$/gmu) ?? [];
  if (status.length!==1 || !/^[-*] `status`: `accepted`[ \t]*$/u.test(status[0])) continue;
  const required = ['date:'+date,'episodeId:moka-diary-'+date,'fictional:true'].map((pair) => {
    const [key,value] = pair.split(':',2);
    return '- `'+key+'`: `'+value+'`';
  });
  const headerLines = header.split('\n').map((line) => line.trimEnd());
  if (!required.every((line) => headerLines.includes(line)) || sections.filter((section) => section.startsWith('モカの日記\n')).length!==1) {
    throw new Error('Invalid registered diary: '+date);
  }
  registered.set(date,{date});
}
function eventsOf(source) {
  const header = source.split(/^## /mu,1)[0];
  if (!/^- `status`: `accepted`[ \t]*$/mu.test(header) || !/^- `fictional`: `true`[ \t]*$/mu.test(header)) return [];
  const block = source.split(/^## /mu).find((section) => section.startsWith('今日の出来事\n'));
  if (!block) return [];
  const lines = block.trimEnd().split('\n').slice(1).filter((line) => line.trim());
  if (lines.length<3 || !/^\|\s*時刻(?:（JST）)?\s*\|\s*場所\s*\|\s*出来事\s*\|\s*$/u.test(lines[0]) || !/^\|\s*:?-{3,}:?\s*\|\s*:?-{3,}:?\s*\|\s*:?-{3,}:?\s*\|\s*$/u.test(lines[1])) return [];
  const rows = lines.slice(2).map((line) => line.match(/^\|\s*((?:[01]\d|2[0-3]):[0-5]\d)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*$/u));
  if (rows.some((row,i) => !row || !row[2].trim() || !row[3].trim() || (i>0 && row[1]<rows[i-1]?.[1]))) return [];
  return rows.map(([,time,place,event]) => ({time,place,event}));
}
const labels = new Intl.DateTimeFormat('ja-JP', {timeZone:'UTC',month:'long',day:'numeric',weekday:'short'});
const heading = new Intl.DateTimeFormat('ja-JP', {timeZone:'UTC',year:'numeric',month:'long'});
const entries = await Promise.all([...registered.values()].sort((a,b) => b.date.localeCompare(a.date)).map(async (item) => {
  if (!datePattern.test(item.date) || Number.isNaN(Date.parse(item.date)) || new Date(item.date).toISOString().slice(0,10)!==item.date) {
    throw new Error('Invalid diary date');
  }
  if (item.image || item.alt || item.threads) {
    if (item.image !== item.date+'.webp' || !item.alt?.trim() || (item.threads !== undefined && (typeof item.threads !== 'string' || !permalink.test(item.threads)))) throw new Error('Invalid diary illustration: '+item.date);
    const image = await readFile(resolve(root,'diary/assets',item.image));
    if (image.toString('ascii',0,4)!=='RIFF' || image.toString('ascii',8,12)!=='WEBP') throw new Error('Invalid WebP: '+item.date);
    if (!Number.isInteger(item.width) || !Number.isInteger(item.height) || item.width < 1 || item.height < 1) throw new Error('Invalid image dimensions');
  }
  const source = (await load('content/diary/'+item.date+'.md')).replaceAll('\r\n','\n');
  const first = source.split('\n',1)[0];
  const title = item.title ?? source.match(/^\*\*今日の題名：(.+?)\*\*$/m)?.[1] ?? first.match(/^# \d{4}-\d{2}-\d{2} — (.+)$/)?.[1];
  if (!title) throw new Error('Missing diary title: '+item.date);
  // Extract the diary prose independently of the optional fictional timeline.
  let body = source.includes('\n## モカの日記\n')
    ? source.split('\n## モカの日記\n')[1].split(/\n## /u)[0]
    : source.slice(first.length).split(/\n## /u)[0];
  if (!body.trim()) throw new Error('Missing diary body');
  body = body.split(/\n(?:これはmoup world|牧野モカ \/ Project Moka|\[公開投稿\])/u)[0];
  const paragraphs = body.trim().split(/\n\s*\n/u).map((part) => part.replace(/\n/u,' ').trim())
    .filter((part) => part && !/^[-|>#]/u.test(part) && part!=='🌻牧野モカの空想日記' && part!=='🌻牧野モカ 今日の出来事')
    .map((part) => part.replace(/^🌻牧野モカ(?:の空想日記| 今日の出来事)｜/u,''));
  if (!paragraphs.length) throw new Error('No publishable diary paragraphs: '+item.date);
  const events = eventsOf(source);
  return {...item,title,paragraphs,events:events.length ? events : (historical[item.date] ?? []),label:labels.format(new Date(item.date)),month:heading.format(new Date(item.date))};
}));

const e = esc;
const sun = '<svg viewBox="0 0 72 72" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="37" cy="30" r="8"/><path d="M37 22c-9-17 9-17 0 0m8 8c18-8 18 8 0 0m-8 8c9 16-7 17 0 0m-8-8c-17 7-18-7 0 0m2-6c-17-5-7-16 0 0m12 0c6-17 17-6 0 0m0 12c17 4 7 16 0 0m-12 0c-6 17-17 6 0 0M38 49c1 6 0 12-3 17m2-7c8-8 14-5 18-4-5 5-12 7-18 4"/></g></svg>';
const dateTag = (d) => '<time datetime="'+e(d.date)+'">'+e(d.label)+'</time>';
const entryUrl = (d) => e(d.date)+'/';
function frame(title, body, nested) {
  const back = nested ? '../' : './';
  return '<!doctype html>\n<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="牧野モカの日記。小さな発見を書き留めた、moup worldの創作ノート。"><title>'+e(title)+'</title><link rel="stylesheet" href="'+back+'notebook.css"></head><body>\n<a class="skip" href="#content">本文へ</a><header class="site-bar"><a class="brand" href="'+back+'">'+sun+'<span>PROJECT MOKA</span></a><nav aria-label="サイト内外のリンク"><a href="'+back+'#archive">日記一覧</a><a href="https://moup.world/moka/">モカについて&nbsp;↗</a></nav></header>\n<main id="content">'+body+'</main>\n<footer class="site-footer"><span>牧野モカ / Project Moka — <a href="https://moup.world/">moup world</a></span><span>掲載内容は、架空のキャラクターによる創作です。</span><a href="https://github.com/midnightnote/project-moka/blob/main/CHARACTER-LICENSE.md">キャラクター利用規約</a></footer>\n</body></html>\n';
}
function figure(d, prefix, priority=false) {
  if (!d.image) return '';
  const caption = d.threads ? '<figcaption><a href="'+e(d.threads)+'">Threadsの投稿を見る <span aria-hidden="true">↗</span></a></figcaption>' : '';
  return '<figure class="photo'+(d.height>d.width?' photo--portrait':'')+'"><img src="'+prefix+'assets/'+e(d.image)+'" width="'+d.width+'" height="'+d.height+'" alt="'+e(d.alt)+'" '+(priority?'fetchpriority="high"':'loading="lazy"')+' decoding="async">'+caption+'</figure>';
}
function dayPlan(d) {
  if (!d.events.length) return '';
  return '<details class="day-plan"><summary>一日の流れ</summary><ol>'+d.events.map((row) => '<li><time datetime="'+e(row.time)+'">'+e(row.time)+'</time><div><strong>'+e(row.place)+'</strong><p>'+e(row.event)+'</p></div></li>').join('')+'</ol></details>';
}
const latest=entries[0];
const cover = '<div class="notebook cover"><section class="cover-copy"><div class="folio">MAKINO MOKA <span>ノート 01</span></div><p class="label">モカの観察ノート</p><h1>モカの<br><em>日記</em></h1><p class="lede">ふと気になったこと。<br>帰り道で見つけた小さな発見。<br>忘れないうちに、ノートにひとこと。</p><p class="signature">'+sun+' 牧野モカ</p><a class="cover-index" href="#archive">日付から読む <span aria-hidden="true">↓</span></a></section><section class="cover-recent" aria-labelledby="latest-title"><div class="tab">最新のページ</div>'+figure(latest,'',true)+'<div class="recent-copy">'+dateTag(latest)+'<h2 id="latest-title"><a href="'+entryUrl(latest)+'">'+e(latest.title)+'</a></h2><p>'+e(latest.paragraphs[0])+'</p><a class="read" href="'+entryUrl(latest)+'">この日記を読む <span aria-hidden="true">→</span></a></div></section></div>';
const groups=Object.groupBy(entries,(d)=>d.month);
const archive='<section id="archive" class="archive" aria-labelledby="archive-title"><div class="archive-head"><span class="label">INDEX</span><h2 id="archive-title">しおりをたどって</h2><p>日付を選んで、好きなページから。</p></div>'+Object.entries(groups).map(([month,items])=>'<section class="month"><h3>'+e(month)+'</h3><ul class="entry-list">'+items.map(d=>'<li><a class="index-note" href="'+entryUrl(d)+'">'+dateTag(d)+'<strong>'+e(d.title)+'</strong></a></li>').join('')+'</ul></section>').join('')+'</section>';
async function output(name, data) {
  const p=resolve(root,name);
  await mkdir(dirname(p),{recursive:true});
  if (process.argv.includes('--check')) {
    if (await readFile(p,'utf8')!==data) throw new Error('Diary page is stale: '+name);
  } else await writeFile(p,data);
}
await output('diary/index.html',frame('モカの日記 | Project Moka',cover+archive,false));
for (const [i,d] of entries.entries()) {
  const older=entries[i+1], newer=entries[i-1];
  const nav='<nav class="page-turn" aria-label="前後の日記">'+(older?'<a rel="prev" href="../'+entryUrl(older)+'"><span>← 前の日記</span>'+e(older.title)+'</a>':'<span></span>')+(newer?'<a rel="next" href="../'+entryUrl(newer)+'"><span>次の日記 →</span>'+e(newer.title)+'</a>':'<a href="../#archive"><span>日記一覧へ →</span>しおりをたどる</a>')+'</nav>';
  const article='<a class="back" href="../#archive">← 日記一覧</a><article class="notebook entry"><header class="entry-head"><p class="label">モカの日記</p>'+dateTag(d)+'<h1>'+e(d.title)+'</h1></header>'+figure(d,'../',true)+'<div class="prose">'+d.paragraphs.map(p=>'<p>'+e(p)+'</p>').join('')+'<p class="signature">'+sun+' モカ</p></div>'+dayPlan(d)+'</article>'+nav;
  await output('diary/'+d.date+'/index.html',frame(d.title+' | モカの日記',article,true));
}
