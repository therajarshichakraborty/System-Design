import { createServer, type Server, IncomingMessage, ServerResponse } from "node:http";

const ports:number[] = (process.env.PORTS ?? "6001,6002,6003").split(",").map(Number);

for(const port in ports){
  createServer((req:IncomingMessage,res:ServerResponse)=>{
    if(req.url === '/health'){
       res.writeHead(200);
        return res.end("ok");
    }
    setTimeout(() => {
        res.writeHead(200, { "content-type": "text/plain" });
        res.end(`hello from :${port}\n`);
      }, Math.random() * 300);
    })
    .listen(port, () => console.log(`backend listening on :${port}`));
}