// The real invoice and product editors are shared with the standalone demo.
function span(src,start,end,value){
  const a=src.indexOf(start),b=src.indexOf(end,a+start.length);
  if(a<0||b<0)throw Error("Missing preview anchor "+start);
  return src.slice(0,a)+value+src.slice(b);
}
export function compose(src) {
  let s=src;
  s=span(s,'<form action="/api/auth/logout"', '</form>', '<form onSubmit={e=>{e.preventDefault();resetDemo(confirmAction)}}><button className="logout-button" title="إعادة ضبط بيانات المعاينة" aria-label="إعادة ضبط بيانات المعاينة"><RefreshCw/></button>');
  s=span(s,'<form action="/api/auth/logout"', '</form>', '<form onSubmit={e=>{e.preventDefault();resetDemo(confirmAction)}}><button className="logout-button" title="إعادة ضبط بيانات المعاينة" aria-label="إعادة ضبط بيانات المعاينة"><RefreshCw/><span>{locale==="ar"?"إعادة":"Rétablir"}</span></button>');
  s=s.replace('data.principal.principalType==="local"&&<strong>{tr("دخول مباشر")}</strong>','<strong>{locale==="ar"?"معاينة":"Démo"}</strong>');
  return 'import {resetDemo} from "../preview/store.mjs";\n'+s;
}
