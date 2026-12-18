/* eslint-disable @typescript-eslint/no-require-imports */
const {name,build}=require("../package.json");
// Every branch ships updates to the same AlKarna Windows product.
// The app ID fixes the uninstall key. The package name fixes the default directory.
if(name!=="alkarna-desktop" || build.appId!=="mr.alkarna.desktop" ||
   build.productName!=="الكرنه" || build.nsis.shortcutName!==build.productName ||
   build.win.executableName || build.nsis.guid || build.nsis.perMachine ||
   build.nsis.deleteAppDataOnUninstall!==false || build.extraMetadata?.contaProfile){
  throw new Error("Unexpected Windows application identity or profile policy");
}
module.exports=build;
