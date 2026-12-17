"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChartNoAxesCombined, ChartNoAxesColumn, ReceiptText, Wallet, HandCoins, TrendingUp, TrendingDown, X } from "lucide-react";
import { useI18n } from "./i18n/provider";
import { accountingNumber as num, money, type BootstrapData } from "./domain";
import { localShopDay } from "../lib/invoice-dates.ts";
import { rankProducts, shiftDay, type Metric, type Performance, type Ranking } from "../lib/performance.ts";

function useLabels(){
  const {locale}=useI18n();
  const t=(ar:string,fr:string)=>locale==="fr"?fr:ar;
  const labels={
    revenue:t("صافي المبيعات","Ventes nettes"),paid:t("المقبوض من الفواتير","Encaissé à la vente"),
    due:t("الدين على الفواتير","Ventes à crédit"),profit:t("مجمل الربح","Marge brute"),
    count:t("فواتير البيع","Factures de vente"),units:t("الكمية المبيعة","Quantité vendue"),invoices:t("عدد الفواتير","Nombre de factures"),
    top:t("الأكثر مبيعًا","Meilleures ventes"),bottom:t("الأقل مبيعًا","Faibles ventes"),idle:t("بدون مبيعات","Sans ventes")
  };
  return {t,labels,locale};
}

type Mode="top"|"bottom"|"idle";
const metrics=["revenue","paid","due","profit","count"] as const;
const icons={revenue:ChartNoAxesCombined,paid:Wallet,due:HandCoins,profit:TrendingUp,count:ReceiptText};
const valueText=(metric:Metric|Ranking,value:number)=>["count","invoices","units"].includes(metric)?num(value):money(value);
const monthDay=(key:string)=>key.split("-").reverse().slice(0,2).join("/");

function Trend({report,metric}:{report:Performance;metric:Metric}){
  const {t,labels}=useLabels();
  const {series,monthly,totals}=report;
  const [hover,setHover]=useState<number|null>(null);
  const values=series.map(p=>p[metric]);
  const peak=values.indexOf(Math.max(...values));
  const current=hover??peak;
  const low=Math.min(...values,0),high=Math.max(...values,0);
  const tick=(high-low)/4||1;
  const factor=10**Math.floor(Math.log10(tick));
  const step=(metric==="count"?Math.max(1,Math.ceil(tick)):Math.ceil(tick/factor)*factor);
  const min=Math.floor(low/step)*step, max=Math.max(min+step,Math.ceil(high/step)*step);
  const ticks=Array.from({length:Math.round((max-min)/step)+1},(_,i)=>min+i*step);
  const y=(v:number)=>100-100*(v-min)/(max-min);
  const x=(i:number)=>series.length===1?50:2+96*i/(series.length-1);
  const at=(i:number)=>x(i)+","+y(values[i]);
  const line=values.map((_,i)=>at(i)).join(" ");
  const unavailable=metric==="profit"&&!totals.costKnown;
  const show=!!(totals.count||totals.revenue||values.some(Boolean));
  return <section className="perf-trend">
    <div className="perf-row">
      <h3>{labels[metric]} <small>{monthly?t("حسب الشهر","par mois"):t("حسب اليوم","par jour")}</small></h3>
      {!unavailable&&show&&<div className="perf-readout" aria-live="polite">
        {hover==null&&series.length>1&&<span>{t("أعلى قيمة","Maximum")}</span>}
        <bdi dir="ltr">{monthDay(series[current].key)}</bdi>
        <strong dir="ltr">{valueText(metric,values[current])}</strong>
      </div>}
    </div>
    {unavailable||!show?<div className="perf-empty">{unavailable?t("تكلفة بعض المبيعات غير معروفة","Coût inconnu pour certaines ventes"):t("لا توجد مبيعات في هذه الفترة","Aucune vente sur cette période")}</div>:
      <div className="perf-chart" dir="ltr">
        <div className="perf-y">{ticks.map((v,i)=><span key={i} style={{top:y(v)+"%"}}>{num(Number(v.toPrecision(10)))}</span>)}</div>
        <div className="perf-plot" role="slider" tabIndex={0} aria-label={labels[metric]} aria-valuemin={1} aria-valuemax={series.length}
          aria-valuenow={current+1} aria-valuetext={series[current].key+" · "+valueText(metric,values[current])}
          onKeyDown={e=>{
            if(e.key==="Escape")setHover(null);
            if(["ArrowRight","ArrowLeft","Home","End"].includes(e.key)){
              e.preventDefault();setHover(e.key==="Home"?0:e.key==="End"?series.length-1:Math.max(0,Math.min(series.length-1,current+(e.key==="ArrowRight"?1:-1))));
            }
          }}
          onPointerMove={e=>{
            const rect=e.currentTarget.getBoundingClientRect();
            setHover(Math.max(0,Math.min(series.length-1,Math.round(((e.clientX-rect.left)/rect.width-.02)/.96*(series.length-1)))));
          }} onPointerLeave={()=>setHover(null)} onBlur={()=>setHover(null)}>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <defs><linearGradient id="revenue-fill" x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="currentColor" stopOpacity=".23"/><stop offset="1" stopColor="currentColor" stopOpacity=".025"/>
            </linearGradient></defs>
            {ticks.map((v,i)=><line key={i} x1={0} x2={100} y1={y(v)} y2={y(v)} stroke={v===0?"#b4c2d6":"#e0e7ef"} vectorEffect="non-scaling-stroke"/>)}
            {series.length===1?<rect x="46" width="8" y={Math.min(y(values[0]),y(0))} height={Math.abs(y(0)-y(values[0]))} fill="currentColor"/>:<>
              <polygon points={x(0)+","+y(0)+" "+line+" "+x(values.length-1)+","+y(0)} fill="url(#revenue-fill)"/>
              <polyline points={line} stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" fill="none"/>
            </>}
            <line x1={x(current)} x2={x(current)} y1={0} y2={100} stroke="currentColor" strokeDasharray="3 4" strokeOpacity=".5" vectorEffect="non-scaling-stroke"/>
          </svg>
          {series.map((p,i)=><div key={p.key} style={{left:x(i)+"%"}} className="perf-col">
            {(values.length<=14||i===current)&&<i className={i===current?"marked":""} style={{top:y(values[i])+"%"}}/>}
            {(i===0||i===series.length-1||i%Math.ceil((series.length-1)/7)===0&&series.length-1-i>=Math.ceil((series.length-1)/12))&&<span>{monthDay(p.key)}</span>}
          </div>)}
        </div>
      </div>}
  </section>;
}

function Products({report}:{report:Performance}){
  const {labels,t}=useLabels();
  const [by,setBy]=useState<Ranking>("units"),[mode,setMode]=useState<Mode>("top");
  const [search,setSearch]=useState("");
  const modal=useRef<HTMLDialogElement>(null);
  const lists=useMemo(()=>({
    top:rankProducts(report.products,by,"top"),bottom:rankProducts(report.products,by,"bottom"),
    idle:rankProducts(report.products,by,"idle")
  }),[report,by]);
  const query=search.trim().toLowerCase();
  const matches=lists[mode].filter(p=>!query||(p.name+" "+p.sku).toLowerCase().includes(query));
  const open=(next:Mode)=>{setSearch("");setMode(next);modal.current?.showModal()};
  const [limit,setLimit]=useState(80);
  const empty=t("لا توجد منتجات مطابقة","Aucun produit correspondant");
  return <section className="perf-products">
    <div className="perf-row">
      <div className="perf-sort"><h3>{t("حركة المنتجات","Produits")}</h3>
        <select aria-label={t("الترتيب حسب","Trier par")} value={by} onChange={e=>setBy(e.target.value as Ranking)}>
          {(["units","revenue","invoices"] as const).map(key=><option key={key} value={key}>{labels[key]}</option>)}
        </select>
      </div>
      <button className="perf-link" onClick={()=>open("idle")}>{labels.idle} ({lists.idle.length})</button>
    </div>
    <div className="perf-pair">
      {(["top","bottom"] as const).map(side=>{
        const rows=lists[side].slice(0,5);
        const ceiling=lists.top[0]?.[by]||1;
        return <section key={side} className={"perf-rank "+side}>
          <div className="perf-row">
            <h4>{side==="top"?<TrendingUp size={17}/>:<TrendingDown size={17}/>}{labels[side]}</h4>
            <button className="perf-link" aria-label={labels[side]+" · "+t("عرض الكل","Tout voir")} onClick={()=>open(side)}>{t("عرض الكل","Tout voir")}</button>
          </div>
          {rows.length?rows.map((p,i)=><div className="perf-bar" key={p.id} title={p.sku+" · "+p.name+" · "+money(p.revenue)}>
            <small>{i+1}</small><span>{p.name}</span><div><i style={{width:(p[by]/ceiling*100)+"%"}}/></div>
            <bdi dir="ltr">{valueText(by,p[by])}</bdi>
          </div>):<div className="perf-empty">{t("لا توجد مبيعات موجبة","Aucune vente positive")}</div>}
        </section>;
      })}
    </div>
    <dialog ref={modal} className="perf-modal" aria-label={labels[mode]} onClose={()=>setLimit(80)} onKeyDown={e=>{if(e.key==="Escape"){e.stopPropagation();modal.current?.close()}}}>
      <div className="perf-row"><h3>{labels[mode]} ({matches.length})</h3>
        <button className="icon" aria-label={t("إغلاق","Fermer")} onClick={()=>modal.current?.close()}><X size={18}/></button>
      </div>
      <input type="text" placeholder={t("بحث بالاسم أو الرمز","Nom ou référence")} aria-label={t("بحث","Recherche")} value={search} onChange={e=>{setSearch(e.target.value);setLimit(80)}}/>
      <div className="perf-list"><table><thead><tr><th>{t("الرمز","Réf.")}</th><th>{t("المنتج","Produit")}</th><th>{labels.units}</th><th>{labels.invoices}</th><th>{labels.revenue}</th></tr></thead>
        <tbody>{matches.slice(0,limit).map(p=><tr key={p.id}><td>{p.sku}</td><td>{p.name}</td><td>{num(p.units)}</td><td>{num(p.invoices)}</td><td><bdi dir="ltr">{money(p.revenue)}</bdi></td></tr>)}</tbody></table>
        {!matches.length&&<div className="perf-empty">{empty}</div>}
        {matches.length>limit&&<button className="perf-link" onClick={()=>setLimit(n=>n+80)}>{t("عرض المزيد","Voir plus")}</button>}
      </div>
    </dialog>
  </section>;
}

function PerformanceContent({query,data}:{query:string;data:BootstrapData}){
  const {labels,t}=useLabels();
  const [report,setReport]=useState<Performance|null>(null);
  const [failed,setFailed]=useState(false);
  const [metric,setMetric]=useState<Metric>("revenue");
  useEffect(()=>{
    const controller=new AbortController();
    fetch("/api/reports?type=sales&view=performance&"+query,{signal:controller.signal,cache:"no-store"})
      .then(async response=>{if(!response.ok)throw Error();return response.json()})
      .then(result=>{if(!controller.signal.aborted){setReport(result);setFailed(false)}})
      .catch(()=>{if(!controller.signal.aborted)setFailed(true)});
    return ()=>controller.abort();
  },[query,data]);
  if(failed)return <p role="alert">{t("تعذر تحميل التقرير. راجع الفترة وأعد المحاولة.","Chargement impossible. Vérifiez la période et réessayez.")}</p>;
  if(!report)return <p role="status">{t("جارٍ تحميل التقرير…","Chargement…")}</p>;
  return <>
    <div className="perf-stats">
      {metrics.map(id=>{
        const Icon=icons[id];
        const value=id==="profit"&&!report.totals.costKnown?t("تكلفة ناقصة","Coût incomplet"):valueText(id,report.totals[id]);
        return <button key={id} aria-pressed={metric===id} className={"perf-stat "+id} onClick={()=>setMetric(id)}>
          <span><Icon size={16}/>{labels[id]}</span><bdi>{value}</bdi>
        </button>;
      })}
    </div>
    <Trend key={metric} metric={metric} report={report}/>
    <Products report={report}/>
  </>;
}

export default function PerformanceReport({data}:{data:BootstrapData}){
  const {t}=useLabels();
  const today=localShopDay();
  const [period,setPeriod]=useState({from:shiftDay(today,-6),to:today});
  const [draft,setDraft]=useState(period);
  const [revision,reload]=useState(0);
  const apply=(from:string,to:string)=>{setPeriod({from,to});setDraft({from,to});reload(v=>v+1)};
  const presets=[{label:t("اليوم","Aujourd’hui"),from:today},{label:t("آخر 7 أيام","7 jours"),from:shiftDay(today,-6)},
    {label:t("آخر 30 يومًا","30 jours"),from:shiftDay(today,-29)},{label:t("هذا الشهر","Ce mois"),from:today.slice(0,8)+"01"}];
  const invalid=!draft.from||!draft.to||draft.from>draft.to||Date.parse(draft.to)-Date.parse(draft.from)>3660*86400000;
  return <div className="performance">
    <div className="perf-toolbar">
      <h2><ChartNoAxesColumn size={20}/>{t("ملخّص الأداء","Bilan des ventes")}</h2>
      <div className="perf-presets">{presets.map(p=><button key={p.label} aria-pressed={p.from===period.from&&period.to===today} onClick={()=>apply(p.from,today)}>{p.label}</button>)}</div>
      <form onSubmit={e=>{e.preventDefault();if(!invalid)apply(draft.from,draft.to)}}>
        <label>{t("من","Du")}<input type="date" dir="ltr" required value={draft.from} onChange={e=>setDraft({...draft,from:e.target.value})}/></label>
        <label>{t("إلى","Au")}<input type="date" dir="ltr" required value={draft.to} onChange={e=>setDraft({...draft,to:e.target.value})}/></label>
        <button className="primary" disabled={invalid}>{t("عرض","Afficher")}</button>
      </form>
    </div>
    {invalid?<small role="alert">{t("راجع تاريخ البداية والنهاية","Vérifiez les dates")}</small>:draft.from!==period.from||draft.to!==period.to?<small>{t("اضغط عرض لتحديث الفترة","Cliquez sur Afficher pour appliquer les dates")}</small>:null}
    <PerformanceContent query={new URLSearchParams(period).toString()} data={data} key={revision}/>
  </div>;
}
