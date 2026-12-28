import {readFileSync,writeFileSync} from "node:fs";
const html=readFileSync("index.html","utf8").replace("/*CLIENT*/",()=>readFileSync("client.js","utf8"));
writeFileSync("page.mjs","export default "+JSON.stringify(html)+";\n");
