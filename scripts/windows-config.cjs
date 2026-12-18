/* eslint-disable @typescript-eslint/no-require-imports */
const {build}=require("../package.json");
const trial=process.env.GITHUB_REF==="refs/heads/feat/conta-unified-v7-20261217" || process.env.CONTA_BUILD_V7_TRIAL==="1";
// Rename only the visible product and shortcuts. Existing trials keep the same
// application ID, installation directory, executable and local data profile.
const trialName="الكرنه – النسخة التجريبية";
module.exports=trial ? {
  ...build,
  appId:"mr.alkarna.desktop.trial7",
  productName:trialName,
  extraMetadata:{name:"conta-v7-trial",contaProfile:"trial7"},
  win:{...build.win,executableName:"Conta-V7-Trial"},
  nsis:{...build.nsis,allowToChangeInstallationDirectory:false,shortcutName:trialName,runAfterFinish:false},
}:build;
