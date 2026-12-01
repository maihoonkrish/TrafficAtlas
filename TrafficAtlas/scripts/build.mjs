import {readFile,mkdir,writeFile,copyFile} from "node:fs/promises";
const content = async path => readFile(new URL("../"+path,import.meta.url),"utf8");
const [data,geo,api,html,css,js,explore]=await Promise.all(["data/trained.json","data/basemap.json","worker/api.js","ui/index.html","ui/style.css","ui/app.js","ui/explore.js"].map(content));
const assets={"/":[html,"text/html"],"/style.css":[css,"text/css"],"/app.js":[explore+"\n"+js,"text/javascript"]};
const handler=`export default {async fetch(request){
 const url=new URL(request.url);
 if(request.method!=="GET")return new Response("Method not allowed",{status:405,headers:{Allow:"GET"}});
 if(url.pathname==="/api/geography")return Response.json(GEO);
 if(url.pathname.startsWith("/api/"))return api(url);
 const asset=Object.hasOwn(ASSETS,url.pathname)&&ASSETS[url.pathname];return asset?new Response(asset[0],{headers:{"Content-Type":asset[1]+"; charset=utf-8"}}):new Response("Not found",{status:404});
}};`;
await mkdir("dist/server",{recursive:true});await mkdir("dist/.openai",{recursive:true});
await copyFile(".openai/hosting.json","dist/.openai/hosting.json");
await writeFile("dist/server/index.js","const DATA="+data+";\nconst GEO="+geo+";\nconst ASSETS="+JSON.stringify(assets)+";\n"+api+"\n"+handler);

