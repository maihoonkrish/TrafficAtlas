import {createServer} from "node:http";
import worker from "../dist/server/index.js";
const i=process.argv.indexOf("--port");
const port=Number(process.env.PORT||(i>=0?process.argv[i+1]:3000));
const server=createServer(async(req,res)=>{
  try{
    const reply=await worker.fetch(new Request(new URL(req.url,"http://localhost"),{method:req.method}));
    res.writeHead(reply.status,Object.fromEntries(reply.headers));res.end(Buffer.from(await reply.arrayBuffer()));
  }catch{res.writeHead(500);res.end("Request failed");}
});
server.listen(port,"0.0.0.0",()=>console.log("Traffic Atlas at http://localhost:"+server.address().port));

