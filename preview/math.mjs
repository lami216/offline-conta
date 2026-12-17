// Quantities are posted as pieces. The operator's entry is kept separately for re-opening.
export const round = x => Number(Number(x).toFixed(6));
export const decimal = x => x === "" ? "" : String(round(x));
export function pricePair(amount, size, fromBox) {
  if (!(size >= 2) || amount === "") return fromBox ? ["", amount] : [amount, ""];
  return fromBox ? [decimal(+amount/size), amount] : [amount, decimal(+amount*size)];
}
export function packing(product, line, field) {
  const size = +(line.packSnapshot?.size ?? product?.packSize ?? 0);
  const q = +line.quantity, price = +line[field];
  const sale = field === "piecePrice";
  const unit = +(line.packSnapshot?.unit ?? (sale ? product?.piecePrice : product?.lastPurchaseCost ?? product?.pieceCost));
  const box = +(line.packSnapshot?.box ?? ((sale ? product?.boxPrice : product?.boxCost) || unit*size));
  const enabled = Number.isInteger(size) && size>1;
  // Compare proportional errors to the two references (geometric midpoint).
  const inferred = enabled && price>0 && box>unit && unit>0 && price*price > box*unit;
  const byBox = enabled && (line.forceUnit ? line.forceUnit!=="piece" : inferred);
  // A large quantity is a piece count. A manual box override supports e.g. 21 whole cartons.
  const countBoxes = byBox && (q<size || line.forceUnit==="boxes");
  const pieces = countBoxes ? q*size : q;
  const unitPrice = byBox ? price/size : price;
  const amount = round(line.lineTotal !== undefined ? +line.lineTotal : pieces*unitPrice);
  return {size,enabled,byBox,countBoxes,pieces,unitPrice,amount,boxes:enabled?Math.floor(pieces/size):0,
    rest:enabled?round(pieces%size):pieces, snapshot:{size,unit,box}};
}
export function normalizeLine(product,line,field) {
  const p=packing(product,line,field);
  if(!p.enabled) return line;
  return {...line,quantity:String(p.pieces),[field]:String(p.unitPrice),
    lineTotalMode:"exact",lineTotal:String(p.amount)};
}
export function editAmount(product,line,field,value) {
  const plan=packing(product,line,field);
  if(!plan.enabled || !(plan.pieces>0))return null;
  const divisor=plan.byBox?plan.pieces/plan.size:plan.pieces;
  return {...line, lineTotal:value, lineTotalMode:"exact", [field]:value===""?"":String(+value/divisor),
    forceUnit:line.forceUnit || (plan.byBox?"carton":"piece")};
}
export function split(total, draft, accounts) {
  const choices = accounts.filter(a=>a.isActive && !a.isArchived).map(a=>a.id).concat("note");
  const multi=draft.length>1;
  let left=round(total), paid=0, reason="";
  const seen=new Set();
  const rows=draft.map(({method,amount},i)=>{
    const auto=!multi || (amount==null && i===draft.length-1);
    const text=auto?decimal(Math.max(0,left)):String(amount??"");
    const value=+text;
    if(!choices.includes(method)) reason ||= "method";
    else if(seen.has(method)) reason ||= "duplicate";
    else if(!Number.isFinite(value)||value<=0||round(value)!==value) reason ||= "amount";
    seen.add(method);
    left=round(left-value);
    if(method!=="note") paid=round(paid+value);
    return {method,amount:value,text,auto};
  });
  if(left<0) reason="over";
  if(!(total>0) || !Number.isSafeInteger(Math.round(total*1e6)))reason="total";
  const implicit=multi && left>0 && !seen.has("note");
  if(left>0&&!implicit) reason ||= "missing";
  const due=round(Math.max(0,total-paid));
  const allocations=rows.map(({method,amount})=>({method,amount}));
  if(implicit)allocations.push({method:"note",amount:left});
  const needsParty=seen.has("note") || implicit;
  return {multi,rows,paid,due,implicit,left,needsParty,allocations,reason,choices};
}
export function addMethod(draft, result) {
  const free=result.choices.find(m=>!draft.some(a=>a.method===m));
  if(!free) return draft;
  const first=result.choices.find(m=>m!==free && !draft.some(a=>a.method===m));
  const next=draft.map((a,i)=>({method:a.method||first||"",amount:a.amount??(i===draft.length-1?"":result.rows[i].text)}));
  if(next.length===1&&!draft[0].method){next[0].method=free;return [...next,{method:first||"",amount:null}]}
  return [...next,{method:free,amount:null}];
}
export function removeMethod(rows,index){
  const next=rows.filter((_,i)=>i!==index);
  if(next.length)next[next.length-1]={...next.at(-1),amount:null};
  return next;
}
