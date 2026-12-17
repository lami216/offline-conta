/* eslint-disable @typescript-eslint/no-require-imports */
const {build}=require("../package.json");
const trial=process.env.GITHUB_REF==="refs/heads/feat/conta-unified-v7-20261217" || process.env.CONTA_BUILD_V7_TRIAL==="1";
module.exports=trial ? {
  ...build,
  appId:"mr.alkarna.desktop.trial7",
  productName:"Conta V7 Trial",
  extraMetadata:{name:"conta-v7-trial",contaProfile:"trial7"},
  win:{...build.win,executableName:"Conta-V7-Trial"},
  nsis:{...build.nsis,allowToChangeInstallationDirectory:false,shortcutName:"Conta V7 Trial"},
}:build;
