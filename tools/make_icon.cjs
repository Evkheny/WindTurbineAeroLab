// original three-blade mark, written as a 512x512 PNG
const zlib=require('zlib'),fs=require('fs');const N=512,px=Buffer.alloc((N*4+1)*N);
const crcT=Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
const crc=b=>{let c=0xffffffff;for(const x of b)c=crcT[(c^x)&255]^(c>>>8);return (c^0xffffffff)>>>0;};
const chunk=(t,d)=>{const h=Buffer.alloc(8);h.writeUInt32BE(d.length);h.write(t,4);const c=Buffer.alloc(4);c.writeUInt32BE(crc(Buffer.concat([h.subarray(4),d])));return Buffer.concat([h,d,c]);};
for(let y=0;y<N;y++)for(let x=0;x<N;x++){const dx=x-256,dy=y-236,r=Math.hypot(dx,dy);let col=Math.hypot(x-256,y-256)<250?[8,20,40,255]:[0,0,0,0];
 for(let b=0;b<3;b++){const a=-Math.PI/2+b*2*Math.PI/3,u=dx*Math.cos(a)+dy*Math.sin(a),v=-dx*Math.sin(a)+dy*Math.cos(a);
  if(u>0&&u<195){const w=30*(1-u/210)+4*Math.min(1,u/30);if(v>-w*0.45&&v<w)col=[235,242,248,255];}}
 if(dy>0&&dy<230&&Math.abs(dx)<8+dy*0.04)col=[140,165,190,255];if(r<28)col=[46,230,200,255];
 px.set(col,y*(N*4+1)+1+x*4);}
const ih=Buffer.alloc(13);ih.writeUInt32BE(N,0);ih.writeUInt32BE(N,4);ih[8]=8;ih[9]=6;
fs.writeFileSync(process.argv[2],Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ih),chunk('IDAT',zlib.deflateSync(px)),chunk('IEND',Buffer.alloc(0))]));
