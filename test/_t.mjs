export const results = [];
export const ok = (name, cond, info = '') => { results.push(!!cond); console.log((cond ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : '')); };
export const done = () => { const f = results.filter(x => !x).length; console.log(f ? `${f} FAILED of ${results.length}` : `ALL ${results.length} PASSED`); process.exit(f ? 1 : 0); };
