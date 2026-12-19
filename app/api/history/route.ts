import { isCloudRequest } from "../../../lib/cloud-runtime.ts";
import { cloudRoute } from "../../../lib/cloud-gateway.ts";
import { requireValidLicense } from "../../../lib/license.ts";
import { getDatabase } from "../../../lib/sqlite.ts";
import { getPrincipalFromRequest, hasCapability, type Capability } from "../../../lib/auth.ts";
import { accountTransferForMovement, accountTransfersByDocumentReference, canReadDocument, canReadDocumentKind, financialDocumentNeedsLegacyNote, financialTransferStatement, isAccountTransferMovement, isEffectiveFinancialMovement, resolveCurrentPartyName, withLegacyFinancialDocumentNotes } from "../../../lib/document-read-model.ts";
import { invoiceEffectiveDay } from "../../../lib/invoice-dates.ts";
import { operationDateSortKey, financialMovementDateCondition, financialOperationDates, markedStockDocumentIds, stockMovementCandidates, stockMovementOperationDates, stockReferenceBatches } from "../../../lib/operation-dates.ts";
import { accountingDatedFinancialKinds } from "../../bank-filters";
import { resolvePartyType } from "../../domain.ts";
import { validateRequiredDateRange } from "../../date-range-validation.ts";
import { classifyStockMovementType, collapseLegacyStockEditMovements, stockMovementInPeriod } from "../../stock-movement.ts";

import { ensureStockSettlementNumberingReady, displayStockMovementDocumentNumber, displayFinancialMovementDocumentNumber, documentReferenceSearchValues } from "../../../lib/document-sequences.ts";

const bounded = (value:string|null, fallback:number, max:number) => {
  const parsed=Number(value);return Number.isInteger(parsed)&&parsed>0?Math.min(parsed,max):fallback;
};

const documentCapabilities: Capability[] = [
  "employees.view", "party.opening.manage", "records.view", "pos.view", "purchases.view", "expenses.view",
  "customers.view", "suppliers.view", "warehouses.transfer", "warehouses.adjust",
  "banks.view", "banks.movements.view",
];

/** Paginated audit history uses the same per-document authorization as bootstrap. */
export async function GET(request:Request){
  if(isCloudRequest(request))return cloudRoute(request,GET);

 const licenseDenied=await requireValidLicense();if(licenseDenied)return licenseDenied;
 const principal=await getPrincipalFromRequest(request);if(!principal)return Response.json({error:"غير مصرح"},{status:401});
 const url=new URL(request.url),resource=url.searchParams.get("resource")??"documents",page=bounded(url.searchParams.get("page"),1,1_000_000),pageSize=bounded(url.searchParams.get("pageSize"),100,250),kind=url.searchParams.get("kind"),from=url.searchParams.get("from"),to=url.searchParams.get("to"),id=url.searchParams.get("id")?.trim()??"",search=url.searchParams.get("q")?.trim().toLocaleLowerCase()??"";
 if(!["documents","stockMovements","financialMovements"].includes(resource))return Response.json({error:"غير مصرح"},{status:403});
 const reportDocumentLookup=resource==="documents"&&Boolean(id)&&hasCapability(principal,"reports.view");
 const recordsAccess=hasCapability(principal,"records.view");
 const allowed=resource==="documents"?(documentCapabilities.some(capability=>hasCapability(principal,capability))||reportDocumentLookup):resource==="stockMovements"?(recordsAccess||hasCapability(principal,"warehouses.inventory.view")):(recordsAccess||hasCapability(principal,"banks.movements.view"));
 if(!allowed)return Response.json({error:"غير مصرح"},{status:403});
 const coarseAccess={can:(capability:string)=>hasCapability(principal,capability as Capability)};
 if(resource==="documents"&&kind&&!reportDocumentLookup&&!canReadDocumentKind(kind,coarseAccess))return Response.json({error:"غير مصرح"},{status:403});
 const status=url.searchParams.get("status")?.trim()??"";
 if(resource==="documents"&&status&&!["all","posted","voided"].includes(status))return Response.json({error:"حالة المستند غير صالحة"},{status:400});
 const query:Record<string,unknown>={};
 let stockActualDate:Record<string,unknown>={},stockDatedDocumentIds:string[]=[];
 if(resource==="documents"&&(status==="posted"||status==="voided"))query.status=status;
 if(id)query.id=id;
 if(kind)query[resource==="documents"?"kind":"type"]=kind;
 const db=await getDatabase(),collection=db.collection(resource);
 if(from||to){
   const start=from?.slice(0,10)??to!.slice(0,10),end=to?.slice(0,10)??from!.slice(0,10);
   if(validateRequiredDateRange(start,end))return Response.json({error:"الفترة غير صالحة"},{status:400});
   const actual = { occurredAt: { ...(from ? { $gte: `${start}T00:00:00.000Z` } : {}), ...(to ? { $lte: `${end}T23:59:59.999Z` } : {}) } };
   const businessDate = { ...(from ? { $gte: start } : {}), ...(to ? { $lte: end } : {}) };
   if (resource === "documents") query.$or = [actual, { invoiceDateVersion: 1, businessDate }, { operationDateVersion: 1, businessDate }];
   else if (resource === "stockMovements") {
     stockActualDate = actual;
     stockDatedDocumentIds = await markedStockDocumentIds(db, from ? start : undefined, to ? end : undefined);
   } else {
     const dates = financialMovementDateCondition(from ? start : undefined, to ? end : undefined, accountingDatedFinancialKinds);
     // Corrected invoice dates live on documents, not on the original payment record.
     const invoices = await db.collection("documents").find({invoiceDateVersion:1, kind:{ $in:["sale","purchase"] }, businessDate}).project({id:1}).toArray();
     if (!invoices.length) Object.assign(query, dates);
     else if (invoices.length <= 1000) query.$or = [dates, {documentId:{$in:invoices.map(row=>row.id)}}];
     // Large ranges are filtered after resolving dates, avoiding unbounded SQL parameters.
   }
 }
 await ensureStockSettlementNumberingReady(db);
 if(resource==="documents"){
   const [parties,candidates]=await Promise.all([
     db.collection("parties").find().toArray(),
     collection.find(query).sort({occurredAt:-1,id:-1}).toArray(),
   ]);
   const customerPartyIds=new Set(parties.filter(party=>resolvePartyType(party)==="customer").map(party=>String(party.id??party._id??"")));
   const supplierPartyIds=new Set(parties.filter(party=>resolvePartyType(party)==="supplier").map(party=>String(party.id??party._id??"")));
   const traderPartyIds=new Set(parties.filter(party=>resolvePartyType(party)==="trader").map(party=>String(party.id??party._id??"")));
   const currentPartyNames=new Map(parties.map(party=>[String(party.id??party._id??""),String(party.name??"")] as const));
   const access={...coarseAccess,customerPartyIds,supplierPartyIds,traderPartyIds};
   const authorized=candidates.filter(document=>reportDocumentLookup||canReadDocument(document,access)).filter(document=>document.kind!=="employee-opening"||hasCapability(principal,"employees.view")).map(document=>resolveCurrentPartyName(document,currentPartyNames));
   const visible=authorized.filter(document=>{
     const day = invoiceEffectiveDay(document);
     return (!from || day >= from.slice(0, 10)) && (!to || day <= to.slice(0, 10)) &&
       (!search || [...documentReferenceSearchValues(document), document.partyName, document.title, document.note, document.warehouseName, ...(Array.isArray(document.lines) ? document.lines : []).map(line => line?.description), document.kind, document.status].join(" ").toLocaleLowerCase().includes(search));
   });
   // Sort before paging. Within the same accounting day keep the original time and id order.
   visible.sort((a,b) => invoiceEffectiveDay(b).localeCompare(invoiceEffectiveDay(a)));
   const total=visible.length,rows=visible.slice((page-1)*pageSize,page*pageSize);
   const missingNotes = rows.filter(financialDocumentNeedsLegacyNote);
   const missingNoteIds = missingNotes.map(row => String(row.id ?? row._id ?? "")).filter(Boolean);
   const transferNoteIds = missingNotes.filter(row => row.kind === "account-transfer").map(row => String(row.id ?? row._id ?? "")).filter(Boolean);
   const [noteMovements, transferNotes] = await Promise.all([
     missingNoteIds.length ? db.collection("financialMovements").find({ documentId: { $in: missingNoteIds }, status: { $ne: "reversed" }, isReversal: { $ne: true } }).toArray() : [],
     transferNoteIds.length ? db.collection("accountTransfers").find({ $or: [{ documentId: { $in: transferNoteIds } }, { id: { $in: transferNoteIds } }, { _id: { $in: transferNoteIds } }] }).toArray() : [],
   ]);
   const documents = withLegacyFinancialDocumentNotes(rows, noteMovements, transferNotes);
   return Response.json({resource,page,pageSize,total,totalPages:Math.ceil(total/pageSize),rows:documents.map(({_id,...row})=>({id:row.id??String(_id),...row}))});
 }
 if(resource==="stockMovements"){
   const candidates = await stockMovementCandidates(db, query, stockActualDate, stockDatedDocumentIds);
   const documentIds = [...new Set(candidates.map(row => String(row.documentId ?? "")).filter(Boolean))];
   const documents = documentIds.length
     ? (await Promise.all(stockReferenceBatches(documentIds).map(ids => db.collection("documents").find({ id: { $in: ids } }).toArray()))).flat()
     : [];
   const documentMap = new Map(documents.map(document => [String(document.id), document]));
   const presented = collapseLegacyStockEditMovements(candidates.map(({ _id, ...row }) => {
     const document = documentMap.get(String(row.documentId));
     return {
       id: row.id ?? String(_id), ...row, occurredAt: row.occurredAt, ...stockMovementOperationDates(row, document),
       documentReference: row.documentNumber, documentNumber: displayStockMovementDocumentNumber(row, document),
       type: classifyStockMovementType(row.type, document),
     };
   }).filter(row => stockMovementInPeriod(row, from?.slice(0, 10), to?.slice(0, 10))));
   const total=presented.length,rows=presented.slice((page-1)*pageSize,page*pageSize);
   return Response.json({resource,page,pageSize,total,totalPages:Math.ceil(total/pageSize),rows});
 }
 const candidates = await collection.find(query).sort({occurredAt:-1,id:-1}).toArray();
 const linkedIds = [...new Set(candidates.map(row => String(row.documentId ?? "")).filter(Boolean))];
 const linked = (await Promise.all(stockReferenceBatches(linkedIds).map(ids => db.collection("documents").find({ id: { $in: ids } }).project({id:1,kind:1,number:1,sequence:1,voucherPrefix:1,voucherSequence:1,invoiceDateVersion:1,dayCutoff:1,operationDateVersion:1,businessDate:1,occurredAt:1,recordedAt:1,createdAt:1,note:1}).toArray()))).flat();
 const linkedById = new Map(linked.map(row => [String(row.id), row]));
 const ordered = candidates.map(row => {
   const dates = financialOperationDates(row, linkedById.get(String(row.documentId)));
   const legacyDay = accountingDatedFinancialKinds.some(kind=>kind===row.type) ? String(row.occurredAt).slice(0,10) : undefined;
   const key = operationDateSortKey({ ...row, ...dates, businessDate: dates.businessDate ?? legacyDay });
   return { row, key };
 }).filter(({key})=>(!from || key.slice(0,10)>=from.slice(0,10)) && (!to || key.slice(0,10)<=to.slice(0,10)))
   .sort((a,b)=>b.key.localeCompare(a.key));
 const total=ordered.length, rows=ordered.slice((page-1)*pageSize,page*pageSize).map(item=>item.row);
 const transferReferences = [...new Set(rows.filter(isAccountTransferMovement)
   .flatMap(row => [row.documentId, row.transferId]).filter(Boolean).map(String))];
 const transfers = transferReferences.length ? await db.collection("accountTransfers").find({
   $or: [{ documentId: { $in: transferReferences } }, { id: { $in: transferReferences } }, { _id: { $in: transferReferences } }],
 }).toArray() : [];
 const transfersByReference = accountTransfersByDocumentReference(transfers);
 return Response.json({resource,page,pageSize,total,totalPages:Math.ceil(total/pageSize),rows:rows.map(({ _id, ...row }) => {
   const document = linkedById.get(String(row.documentId));
   const transfer = accountTransferForMovement(row, transfersByReference);
   const note = isEffectiveFinancialMovement(row) && isAccountTransferMovement(row)
     ? financialTransferStatement(row, transfer, document) || null : row.note;
   return { id: row.id ?? String(_id), ...row, note, ...financialOperationDates(row, document),
     documentReference: row.documentNumber, documentNumber: displayFinancialMovementDocumentNumber(row, document) };
 })});
}
