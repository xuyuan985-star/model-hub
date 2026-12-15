// Local DSH Go plugin. Receives only the text approved on the task card.
export const name = 'local-lingda-text';

export function apply(ctx) {
  ctx.inject(['dshGo'], api => {
    api.dshGo.on('json', ({draft}) => {
      try {
        const output=JSON.stringify(JSON.parse(draft),null,2);
        return output.length>2000 ? {toast:'格式化结果超过 2000 字，请分段处理'} : {insert:output};
      } catch (_) { return {toast:'无法解析，请检查 JSON 格式'}; }
    });
    api.dshGo.on('outline', ({draft}) => {
      const lines=String(draft||'').split(/\r?\n/);
      const headings=lines.filter(line=>/^#{1,6}\s+\S/.test(line));
      return headings.length ? {insert:headings.join('\n').slice(0,2000)} : {toast:'没有找到 Markdown 标题'};
    });
  });
}
