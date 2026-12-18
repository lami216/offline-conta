# QR support

These browser bundles are loaded from disk and are unchanged from their upstream release commits. No CDN or external decoder is used.

| File | Package and upstream revision | License | SHA-256 |
| --- | --- | --- | --- |
| qrcode.js | [qrcode-generator 2.0.4](https://github.com/kazuhikoarase/qrcode-generator/blob/83b7e8fe3fddd3b0368dbafd6ce56995bd25e3c8/js/dist/qrcode.js) | [MIT](qrcode-LICENSE.txt) | 79ec86f82856005b1c887905cfccfcfbec3821ca61c7fd5a952faa5f778f791c |
| jsQR.js | [jsqr 1.4.0](https://github.com/cozmo/jsQR/blob/49a9633931fb8030ac2fc9cecc121d6e5a19f9a3/dist/jsQR.js) | [Apache-2.0](jsQR-LICENSE.txt) | bc40c8a15196236b2314db0856f72ca0b49980cd5413b8c852a7349f5fee0859 |

Load both as classic scripts before recovery-qr.js. Distribute both license texts with any standalone build. QR input consists of untrusted text and must always be verified by the recovery protocol before use.
