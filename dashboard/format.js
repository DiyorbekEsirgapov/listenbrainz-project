// Display-only formatting: full-precision CSV values are never changed.
(function(root){
  function predictions(rows){return rows.map(row=>{
    const copy={...row};
    for(const key of ['persistence','ridge','shallow_tree']) {
      if(copy[key]!==''&&Number.isFinite(Number(copy[key])))copy[key]=Number(copy[key]).toFixed(2);
    }
    return copy;
  });}
  const api={predictions};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else root.pilotFormat=api;
})(globalThis);
