import { isDatedPost } from "./activity-changes.ts";
import { invoiceEffectiveDay, localShopDay } from "./invoice-dates.ts";
import { shopDayAt, MIDNIGHT } from "./shop-day.ts";
import { SHOP_DAY_SETTINGS_ID, getDayCutoff } from "./shop-day-settings.ts";
import { randomUUID } from "node:crypto";
import type { SqliteDatabase, SqliteSession, DbDocument } from "./sqlite.ts";
import { getPrincipalFromRequest, hasCapability, type Principal, type Capability } from "./auth.ts";
import { displayDocumentNumber, displayFinancialMovementDocumentNumber } from "./document-sequences.ts";
import { canReadDocument, financialDocumentNeedsLegacyNote, withLegacyFinancialDocumentNotes } from "./document-read-model.ts";
import type { ActivityActor, ActivityChange, ActivityEntityType, ActivityRow, ActivityValues } from "../app/activity-types.ts";

type Row = DbDocument;
type Target = { collection: string; entityType: ActivityEntityType; id: string };
export const ACTIVITY_ACTION = "activity.operation";
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const fields: Record<string, string[]> = {
  document: ["id","number","sequence","settlementSequence","voucherSequence","voucherPrefix","kind","status","occurredAt","recordedAt","businessDate","createdAt","updatedAt","revision","partyId","partyName","partyType","employeeId","employeeName","warehouseId","warehouseName","destinationWarehouseId","destinationWarehouseName","fromAccountId","toAccountId","paymentMethod","total","paidTotal","dueTotal","cashAmount","note","title","voidedAt","voidReason","partyCashDirection","partyBalanceBefore","partyBalanceDelta","partyBalanceAfter","employeePaymentDirection","employeeOpeningDirection","balanceDelta","salaryReserveReleased","amount","reason","periodStart","periodEnd"],
  product: ["id","sku","name","barcode","categoryId","piecePrice","wholesalePrice","pieceCost","openingCost","lastPurchaseCost","stocks","note","isArchived","archivedAt","expiryDate","revision"],
  party: ["id","name","phone","partyType","receivable","payable","net","isArchived","revision"],
  employee: ["id","name","phone","startDate","accountStartDate","balance","isArchived","isDeleted","deletedAt","revision"],
  warehouse: ["id","name","isSalesDefault","isArchived","revision"],
  "payment-account": ["id","code","name","balance","openingBalance","isActive","isArchived","allowNegativeBalance","revision"],
  "expense-category": ["id","name","kind","isArchived","revision"],
  "product-category": ["id","name","isArchived","revision"],
  user: ["id","username","name","isActive","owner","permissions","createdAt","updatedAt","passwordChanged"],
  settings: ["id","storeName","storePhone","storeAddress","storeAddressAr","storeAddressFr","registrationNumber","taxNumber","footerNote","nameFont","nameFontSize","nameFontWeight","code","availableCodes","updatedAt","schemaVersion"],
  backup: ["createdAt","format","schemaVersion","appVersion","recordCount"],
  import: ["id","sourceType","state","phase","phaseIndex","fingerprint","createdAt","completedAt","processed","created","existing"],
  session: ["id","username","name"],
};
fields.document.push("recordedDay", "paymentAccountName", "fromAccountName", "toAccountName", "accountAdjustmentDirection", "expenseCategoryName", "partyOpeningDirection", "stockDelta");
fields.document.push("dayCutoff", "overnightPosting");
fields.settings.push("dayCutoff");
fields.product.push("packSize", "boxPrice", "boxCost");
const lineFields = ["id","productId","description","quantity","unitPrice","lineTotal","lineTotalMode","costAtSale","grossProfit","warehouseId"];
const pick = (row: Row, keys: string[]) => {
  const selected: Record<string,unknown>={};
  for(const key of keys){const value=row[key];
    if(value===null||typeof value==="string"||typeof value==="boolean"||(typeof value==="number"&&Number.isFinite(value)))selected[key]=value;
    else if(["permissions","availableCodes"].includes(key)&&Array.isArray(value))selected[key]=value.filter(item=>typeof item==="string");
    else if(key==="stocks"&&value&&typeof value==="object"&&!Array.isArray(value))selected[key]=Object.fromEntries(Object.entries(value).filter(([,quantity])=>typeof quantity==="number"&&Number.isFinite(quantity)));
  }return selected;
};
/** Only an explicit field allowlist may enter the journal, never request bodies or credentials. */
export function activityValues(kind: ActivityEntityType, row: Row | null | undefined): ActivityValues | null {
  if (!row) return null;
  const value = pick(row, fields[kind] ?? []);
  if (kind === "document" && Array.isArray(row.lines)) value.lines = row.lines.map((line: Row) => pick(line, lineFields));
  if (kind === "document" && Array.isArray(row.tenders)) value.tenders = row.tenders.filter((part: unknown)=>part && typeof part==="object").map((part: Row)=>pick(part,["method","amount"]));
  if (kind === "employee" && Array.isArray(row.agreements)) value.agreements = row.agreements.map((agreement: Row) => pick(agreement, ["id","startDate","amount","intervalMonths","entitlement","canceledAt","endDate"]));
  if (kind === "warehouse" || kind === "settings") value.id = String(row.id ?? row._id ?? "");
  if(kind==="settings"&&row.storeLogoDataUrl!==undefined)value.logoPresent=Boolean(row.storeLogoDataUrl);
  return value;
}
export function activityActor(principal: Principal): ActivityActor {
  return { type: principal.principalType, ...(principal.principalType === "user" ? { id: principal.userId } : principal.principalType === "owner" ? { id: "owner" } : {}), name: principal.name };
}
export async function requestActivityActor(request: Request) { const principal=await getPrincipalFromRequest(request);if(!principal)throw Object.assign(new Error("غير مصرح"),{status:401});return activityActor(principal); }
export async function activityNotice(db: SqliteDatabase, actor: ActivityActor, action: string, entityType: ActivityEntityType, entityId: string, before: Row|null, after: Row|null, reference=entityId) {
  const work=()=>appendActivity(db,{action,entityType,entityId,reference,actor,origin:actor.type==="system"?"system":"live",changes:[{entityType,entityId,before:activityValues(entityType,before),after:activityValues(entityType,after)}]});
  return db.native.inTransaction?work():db.transaction(work);
}
const collectionTypes: Record<string, ActivityEntityType> = { documents:"document", products:"product", productCategories:"product-category", parties:"party", employees:"employee", warehouses:"warehouse", paymentAccounts:"payment-account", expenseCategories:"expense-category", users:"user", appSettings:"settings" };
function primaryTarget(action: string, input: Row): Target {
  if (action === "day-cutoff.update") return { collection: "appSettings", entityType: "settings", id: SHOP_DAY_SETTINGS_ID };
  const group = action.split(".")[0], create = /\.(?:post|create)$/.test(action);
  const collection = group === "product" ? "products" : group === "product-category" ? "productCategories" : group === "warehouse" ? "warehouses" : ["party","trader"].includes(group) ? "parties" : group === "employee" ? "employees" : group === "payment-account" || group === "account-opening-balance-correction" ? "paymentAccounts" : group === "expense-category" ? "expenseCategories" : group === "users" ? "users" : action.startsWith("settings.") ? "appSettings" : "documents";
  return { collection, entityType: collectionTypes[collection], id: create && group!=="account-opening-balance-correction" ? "" : text(input.documentId ?? input.id ?? input.transferId ?? input.accountId ?? input.warehouseId) };
}
async function loadTarget(db: SqliteDatabase, target: Target, action: string) {
  if (!target.id) return null;
  if (target.entityType === "settings" && target.id === SHOP_DAY_SETTINGS_ID) {
    return { id: target.id, dayCutoff: await getDayCutoff(db) };
  }
  const criteria = target.collection === "warehouses" || target.collection === "appSettings"
    ? { $or: [{ id: target.id }, { _id: target.id }] } : { id: target.id };
  const stored = await db.collection(target.collection).findOne(criteria);
  if (target.entityType !== "document") return stored;
  const transfer = action.startsWith("account-transfer.") && (!stored || financialDocumentNeedsLegacyNote(stored))
    ? await db.collection("accountTransfers").findOne({ $or: [{ id: target.id }, { documentId: target.id }] })
    : undefined;
  const adjustments = !stored && action.startsWith("account-adjustment.")
    ? await db.collection("financialMovements").find({ documentId: target.id,
      type: { $in: ["manual-deposit", "manual-withdrawal"] }, status: { $ne: "reversed" }, isReversal: { $ne: true },
    }).limit(2).toArray() : [];
  const adjustment = adjustments.length === 1 ? adjustments[0] : undefined;
  let row = stored ?? (transfer && {
    ...transfer, id: target.id, kind: "account-transfer", status: transfer.status ?? "posted",
    paymentMethod: transfer.fromAccountId, total: transfer.amount,
  }) ?? (adjustment && {
    ...adjustment, id: target.id, kind: "account-adjustment", status: "posted",
    number: adjustment.documentNumber, total: adjustment.amount,
    accountAdjustmentDirection: adjustment.type === "manual-deposit" ? "deposit" : "withdrawal",
  });
  if (!row) return null;
  if (financialDocumentNeedsLegacyNote(row)) {
    const movements = await db.collection("financialMovements").find({ documentId: target.id }).toArray();
    [row] = withLegacyFinancialDocumentNotes([row], movements, transfer ? [transfer] : []);
  }
  const accountNames = new Map<string, string>();
  for (const reference of new Set([row.paymentMethod, row.fromAccountId, row.toAccountId].map(text))) {
    if (!reference || reference === "note") continue;
    const accounts = db.collection("paymentAccounts");
    const account = await accounts.findOne({ id: reference }) ?? await accounts.findOne({ code: reference });
    if (account && text(account.name)) accountNames.set(reference, text(account.name));
  }
  const party = row.partyId ? await db.collection("parties").findOne({ id: row.partyId }) : null;
  return {
    ...row,
    // Capture the day used in reports while the source still has its version
    // markers. Legacy invoices can carry an unused, stale businessDate.
    ...(row.kind === "sale" || row.kind === "purchase" ? { businessDate: invoiceEffectiveDay(row) } : {}),
    ...(party ? { partyType: party.partyType ?? "supplier" } : {}),
    paymentAccountName: accountNames.get(text(row.paymentMethod)),
    fromAccountName: accountNames.get(text(row.fromAccountId)),
    toAccountName: accountNames.get(text(row.toAccountId)),
  };
}
export type ActivityCapture = { action: string; input: Row; primary: Target; targets: Target[]; before: Map<string, ActivityValues | null>; actor: ActivityActor; origin: "live" | "system"; auditCursor:number };
const targetKey = (target: Target) => `${target.collection}:${target.id}`;
/** Reads only the entities named by this operation and its saved source; no global snapshot. */
export async function beginActivity(db: SqliteDatabase, action: string, input: Row, actor: ActivityActor, origin: "live" | "system" = "live"): Promise<ActivityCapture> {
  const primary = primaryTarget(action, input);
  if(action.startsWith("account-opening-balance-correction.")&&!input.accountId){const movement=await db.collection("financialMovements").findOne({$or:[{id:text(input.movementId??input.documentId)},{documentId:text(input.documentId)}]});if(movement){const account=await db.collection("paymentAccounts").findOne({$or:[{id:movement.paymentMethod},{code:movement.paymentMethod}]});if(account)primary.id=String(account.id);}}
  const original = await loadTarget(db, primary, action), targets = new Map<string, Target>();
  const add = (collection: string, value: unknown) => { const id = text(value); if (id) { const target={collection,entityType:collectionTypes[collection],id}; targets.set(targetKey(target),target); } };
  if (primary.id) targets.set(targetKey(primary), primary);
  if(action==="warehouse.default"){const previous=await db.collection("warehouses").findOne({isSalesDefault:true});if(previous)add("warehouses",previous.id??previous._id);}
  add("parties", input.partyId);add("parties",original?.partyId);add("employees",input.employeeId);add("employees",original?.employeeId);
  if(primary.entityType==="document"&&primary.id&&!original){const movements=await db.collection("financialMovements").find({documentId:primary.id}).toArray();for(const movement of movements){const account=await db.collection("paymentAccounts").findOne({$or:[{id:movement.paymentMethod},{code:movement.paymentMethod}]});if(account)add("paymentAccounts",account.id);}}
  const lines = [...(Array.isArray(input.lines) ? input.lines : []), ...(Array.isArray(original?.lines) ? original.lines : [])];
  for (const line of lines) add("products",line.productId);
  for (const key of ["paymentMethod","accountId","fromAccountId","toAccountId","sourceAccountId","destinationAccountId"]) {
    for (const value of [input[key],original?.[key]]) { if (!text(value) || value === "note") continue; const account=await db.collection("paymentAccounts").findOne({$or:[{id:text(value)},{code:text(value)}]}); if(account)add("paymentAccounts",account.id); }
  }
  const before = new Map<string, ActivityValues | null>();
  for (const target of targets.values()) before.set(targetKey(target), activityValues(target.entityType, target === primary ? original : await loadTarget(db, target, action)));
  const auditCursor=Number((db.native.prepare("SELECT COALESCE(MAX(rowid),0) value FROM audit_events").get() as {value:number}).value);
  return {action,input,primary,targets:[...targets.values()],before,actor,origin,auditCursor};
}
function eventSequence(db: SqliteDatabase) {
  return Number((db.native.prepare("SELECT COALESCE(MAX(json_extract(data_json,'$.sequence')),0) value FROM audit_events WHERE json_extract(data_json,'$.action')='activity.operation' AND json_extract(data_json,'$.activityVersion')=1").get() as {value:number}).value)+1;
}
export function appendActivitySync(db: SqliteDatabase, event: Omit<ActivityRow,"id"|"sequence"|"recordedAt">) {
  if (!db.native.inTransaction) throw new Error("Activity must commit with its operation");
  const row: ActivityRow = {...event,id:`activity-${randomUUID()}`,sequence:eventSequence(db),recordedAt:new Date().toISOString()};
  db.native.prepare("INSERT INTO audit_events(record_key,data_json) VALUES(?,?)").run(row.id,JSON.stringify({...row,_id:row.id,action:ACTIVITY_ACTION,operation:row.action,activityVersion:1,status:"committed",createdAt:row.recordedAt}));
  return row;
}
export async function appendActivity(db: SqliteDatabase, event: Omit<ActivityRow,"id"|"sequence"|"recordedAt">) {return appendActivitySync(db,event);}
export async function finishActivity(db: SqliteDatabase, capture: ActivityCapture, result: unknown) {
  const resultId = typeof result === "string" ? result : result && typeof result === "object" ? text((result as Row).id) : "";
  let primary = {...capture.primary,id:capture.primary.id || resultId};const targetMap = new Map(capture.targets.map(target=>[targetKey(target),target]));
  if(primary.id)targetMap.set(targetKey(primary),primary);
  const proofs=(db.native.prepare("SELECT data_json FROM audit_events WHERE rowid>? AND json_extract(data_json,'$.status')='committed' AND json_extract(data_json,'$.action')<>'activity.operation' ORDER BY rowid").all(capture.auditCursor) as Array<{data_json:string}>).map(row=>JSON.parse(row.data_json) as Row);
  for(const proof of proofs){const after=proof.afterDocument??proof.after,before=proof.beforeDocument??proof.before;if(!after?.id)continue;const collection=after.kind?"documents":String(proof.action).startsWith("payroll.")?"employees":null;if(!collection)continue;const target:Target={collection,entityType:collectionTypes[collection],id:String(after.id)},key=targetKey(target);if(!targetMap.has(key)){targetMap.set(key,target);capture.before.set(key,activityValues(target.entityType,before));}}
  const changes: ActivityChange[] = [];
  for(const target of targetMap.values()) { const before=capture.before.get(targetKey(target))??null,after=activityValues(target.entityType,await loadTarget(db, target, capture.action)); if(JSON.stringify(before)!==JSON.stringify(after))changes.push({entityType:target.entityType,entityId:target.id,before,after}); }
  if(capture.primary.entityType==="user"&&capture.input.passwordChanged===true){let user=changes.find(change=>change.entityType==="user"&&change.entityId===primary.id);if(!user){user={entityType:"user",entityId:primary.id,before:capture.before.get(targetKey(primary))??null,after:activityValues("user",await loadTarget(db, primary, capture.action))};changes.push(user);}if(user.after)user.after.passwordChanged=true;}
  if(!changes.length)return null;
  if(!primary.id||!changes.some(change=>change.entityType===primary.entityType&&change.entityId===primary.id)){const first=changes[0];primary={collection:"",entityType:first.entityType,id:first.entityId};}
  const primaryChange=changes.find(change=>change.entityType===primary.entityType&&change.entityId===primary.id),value=primaryChange?.after??primaryChange?.before;
  if (isDatedPost(capture.action) && value && typeof value.recordedAt === "string" && Number.isFinite(Date.parse(value.recordedAt))) {
    const stamp = new Date(value.recordedAt);
    value.recordedDay = localShopDay(stamp);
    // Freeze the reason at posting time. A later cutoff change, correction or
    // restore must not turn an automatic rollover into a manual date alert.
    if (typeof value.dayCutoff === "string") {
      const expected = shopDayAt(stamp, value.dayCutoff);
      if (expected !== value.recordedDay) {
        const selected = capture.action === "expense.post" || capture.action === "employee-payment.post"
          ? capture.input.occurredAt : capture.input.businessDate;
        value.overnightPosting = selected === undefined && value.businessDate === expected ? "automatic" : "manual";
      }
    }
  }
  let reference=primary.entityType==="document"?displayDocumentNumber(value??{}):String(value?.name??value?.username??primary.id);
  if (capture.action === "day-cutoff.update") reference = String(value?.dayCutoff ?? MIDNIGHT);
  if(capture.action.startsWith("account-opening-balance-correction.")||capture.action==="payment-account.create"){const movement=await db.collection("financialMovements").findOne(capture.action==="payment-account.create"?{paymentMethod:primary.id,type:"opening-balance"}:{$or:[{id:resultId},{id:text(capture.input.movementId??capture.input.documentId)}]});if(movement)reference=displayFinancialMovementDocumentNumber(movement);}
  return appendActivity(db,{action:capture.action,entityType:primary.entityType,entityId:primary.id,reference,actor:capture.actor,origin:capture.origin,changes,...(value?.kind?{documentKind:String(value.kind)}:{}),...(value?.businessDate?{businessDate:String(value.businessDate)}:{}),...(text(capture.input.reason)?{reason:text(capture.input.reason)}:{})});
}
export async function activityMutation<T>(db: SqliteDatabase, action: string, input: Row, actor: ActivityActor, work: (session: SqliteSession)=>Promise<T>): Promise<T> {
  const run=async(session:SqliteSession)=>{const capture=await beginActivity(db,action,input,actor);const result=await work(session);await finishActivity(db,capture,result);return result;};
  return db.native.inTransaction?run({}):db.transaction(run);
}
/** The existing payroll audit is authoritative; group only newly emitted source events. */
export async function automaticActivity<T>(db: SqliteDatabase, work: ()=>Promise<T>) {
  if(!db.native.inTransaction)throw new Error("Automatic activity requires its source transaction");
  const previous=Number((db.native.prepare("SELECT COALESCE(MAX(rowid),0) value FROM audit_events").get() as {value:number}).value);
  const result=await work();
  systemActivityAfter(db,previous);
  return result;
}
export function activityAuditCursor(db: SqliteDatabase) {return Number((db.native.prepare("SELECT COALESCE(MAX(rowid),0) value FROM audit_events").get() as {value:number}).value);}
export function systemActivityAfter(db: SqliteDatabase, cursor: number) {
  const sources=(db.native.prepare("SELECT data_json FROM audit_events WHERE rowid>? AND json_extract(data_json,'$.action') IN ('payroll.employee-accrual.automatic','payroll.employee.resume-repair','sale-cost-recovery.automatic','stock-data-recovery.automatic') ORDER BY rowid").all(cursor) as Array<{data_json:string}>).map(row=>JSON.parse(row.data_json) as Row);
  for(const source of sources){const kind:ActivityEntityType=source.beforeProduct?"product":source.afterDocument||source.after?.kind?"document":"employee",afterSource=source.afterProduct??source.afterDocument??source.after,beforeSource=source.beforeProduct??source.beforeDocument??source.before,entityId=String(source.entityId);appendActivitySync(db,{action:source.action,entityType:kind,entityId,reference:kind==="document"?displayDocumentNumber(afterSource??{}):String(afterSource?.name??entityId),...(kind==="document"?{documentKind:String(afterSource?.kind??"")}:{}) ,actor:{type:"system",name:"النظام"},origin:"system",changes:[{entityType:kind,entityId,before:activityValues(kind,beforeSource),after:activityValues(kind,afterSource)}]});}
}
function any(principal: Principal, ...caps: string[]) { return caps.some(cap=>hasCapability(principal,cap as Capability)); }
export function canReadActivityChange(change: ActivityChange, principal: Principal) {
  const value=change.after??change.before??{}, role=String(value.partyType??"");
  switch(change.entityType){
    case "document": {
      const partyId=String(value.partyId??"");
      return canReadDocument(value,{can:capability=>hasCapability(principal,capability as Capability),customerPartyIds:new Set(role==="customer"?[partyId]:[]),supplierPartyIds:new Set(role==="supplier"?[partyId]:[]),traderPartyIds:new Set(role==="trader"?[partyId]:[])});
    }
    case "party": return role==="trader"?any(principal,"customers.view")&&any(principal,"suppliers.view"):any(principal,role==="customer"?"customers.view":"suppliers.view");
    case "employee": return any(principal,"employees.view");
    case "product": return any(principal,"products.view","warehouses.inventory.view");
    case "warehouse": return any(principal,"warehouses.view","warehouses.inventory.view");
    case "payment-account": return any(principal,"banks.view","banks.movements.view");
    case "expense-category": return any(principal,"expenses.view");
    case "product-category": return any(principal,"products.view");
    case "user": case "session": return any(principal,"settings.users.manage");
    case "settings": return change.entityId === SHOP_DAY_SETTINGS_ID
      ? principal.principalType === "owner" || principal.principalType === "local"
      : any(principal,"settings.branding.manage");
    case "backup": return any(principal,"settings.backup.manage");
    case "import": return any(principal,"settings.legacy.import");
  }
}
export function isActivityRecord(row: Row): boolean { return row.action===ACTIVITY_ACTION&&row.activityVersion===1; }
/** Older domain proof events are deliberately not interpreted or rewritten. */
export function validateActivityRecords(rows: Row[]) {
  const ids=new Set<string>(), sequences=new Set<number>();
  for(const row of rows.filter(isActivityRecord)){
    if(!text(row.id)||ids.has(row.id)||!Number.isSafeInteger(row.sequence)||row.sequence<1||sequences.has(row.sequence)||!Number.isFinite(Date.parse(row.recordedAt))||!text(row.operation)||!row.actor||!["owner","user","local","system"].includes(row.actor.type)||!text(row.actor.name)||!["live","system","imported"].includes(row.origin)||!Array.isArray(row.changes)||!row.changes.length)throw new Error("بيانات سجل النشاط غير صالحة");
    for(const change of row.changes){if(!change||!fields[change.entityType]||!text(change.entityId)||!(change.before===null||change.before&&typeof change.before==="object"&&!Array.isArray(change.before))||!(change.after===null||change.after&&typeof change.after==="object"&&!Array.isArray(change.after)))throw new Error("تفاصيل سجل النشاط غير صالحة");}
    if(!row.changes.some((change:ActivityChange)=>change.entityType===row.entityType&&change.entityId===row.entityId))throw new Error("مرجع سجل النشاط غير صالح");
    ids.add(row.id);sequences.add(row.sequence);
  }
}
/** Restore may replace business data, but must not erase this installation's activity journal. */
export function activityForRestore(db: SqliteDatabase, incoming: Row[]) {
  const current=(db.native.prepare("SELECT data_json FROM audit_events WHERE json_extract(data_json,'$.action')='activity.operation' AND json_extract(data_json,'$.activityVersion')=1 ORDER BY json_extract(data_json,'$.sequence')").all() as Array<{data_json:string}>).map(row=>JSON.parse(row.data_json) as Row);
  validateActivityRecords(current);validateActivityRecords(incoming);
  const byId=new Map(current.map(row=>[String(row.id),row]));let sequence=current.reduce((max,row)=>Math.max(max,Number(row.sequence)),0);
  const canonical=(value:unknown):unknown=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([key,item])=>[key,canonical(item)])):value;
  const identity=(row:Row)=>{const selected={...row};delete selected._id;delete selected.sequence;delete selected.origin;return JSON.stringify(canonical(selected));};
  for(const row of incoming.filter(isActivityRecord).sort((left,right)=>Number(left.sequence)-Number(right.sequence))){const previous=byId.get(String(row.id));if(previous){if(identity(previous)!==identity(row))throw new Error("سجل نشاط يحمل المعرف نفسه ببيانات مختلفة");}else byId.set(String(row.id),{...row,sequence:++sequence,origin:"imported"});}
  return [...incoming.filter(row=>!isActivityRecord(row)),...byId.values()];
}
export function projectActivity(row: Row, principal: Principal): ActivityRow | null {
  if(!isActivityRecord(row)||!Array.isArray(row.changes))return null;
  const changes: ActivityChange[]=row.changes.map((change:ActivityChange)=>({...change,before:activityValues(change.entityType,change.before),after:activityValues(change.entityType,change.after)})).filter((change:ActivityChange)=>canReadActivityChange(change,principal));
  const primary=changes.find(change=>change.entityType===row.entityType&&change.entityId===row.entityId);
  if(!primary)return null;
  return {id:String(row.id),sequence:Number(row.sequence),recordedAt:String(row.recordedAt),action:String(row.operation),entityType:row.entityType,entityId:String(row.entityId),reference:String(row.reference??""),actor:{type:row.actor.type,name:String(row.actor.name),...(row.actor.id?{id:String(row.actor.id)}:{})},origin:row.origin,changes,...(row.documentKind?{documentKind:String(row.documentKind)}:{}),...(row.businessDate?{businessDate:String(row.businessDate)}:{}),...(row.reason?{reason:String(row.reason)}:{})};
}
