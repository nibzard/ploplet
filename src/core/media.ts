const types: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  pdf: "application/pdf",
  mp4: "video/mp4",
  webm: "video/webm",
};
export function mediaType(path: string) {
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return path.includes(".") && Object.hasOwn(types, ext)
    ? types[ext]
    : undefined;
}

// Only the generated PDF reader can load these scripts. Never serve a PDF
// as an active browser plugin or grant the frame same-origin permissions.
export function media(
  bytes: ArrayBuffer,
  type: string,
  origin: string,
  dest: string | null,
  parent: string,
) {
  const pdf = type === "application/pdf";
  const headers = {
    Vary: "Accept, Sec-Fetch-Dest",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  };
  if (dest !== "iframe") {
    if (pdf || dest !== "image") return new Response(null, { status: 404 });
    return new Response(bytes, {
      headers: {
        ...headers,
        "Content-Type": type,
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  }
  const data = btoa(String.fromCharCode(...new Uint8Array(bytes)));
  const content = pdf
    ? `<p>Loading PDF…</p><script type="module">
 try{
   const lib=await import('/pdf.min.mjs');
   lib.GlobalWorkerOptions.workerSrc=new URL('/pdf.worker.min.mjs',location.href).href;
   const doc=await lib.getDocument({data:Uint8Array.from(atob('${data}'),c=>c.charCodeAt(0)),useWasm:false,maxImageSize:16000000}).promise;
   const label=document.querySelector('p');
   const render=async canvas=>{
     const page=await doc.getPage(Number(canvas.dataset.page));
     const bounds=page.getViewport({scale:1});
     const viewport=page.getViewport({scale:Math.min(2,2400/Math.max(bounds.width,bounds.height))});
     canvas.width=viewport.width;canvas.height=viewport.height;
     await page.render({canvas,viewport}).promise;
   };
   const observer=new IntersectionObserver(items=>{
     for(const item of items)if(item.isIntersecting){
       observer.unobserve(item.target);
       render(item.target).catch(()=>item.target.replaceWith("Page unavailable"));
     }
   },{rootMargin:'500px'});
   for(let i=1;i<=Math.min(doc.numPages,100);i++){
     const canvas=document.createElement('canvas');
     canvas.dataset.page=i;canvas.width=1;canvas.height=1;
     canvas.setAttribute('aria-label','Page '+i);
     document.body.append(canvas);observer.observe(canvas);
   }
   if(doc.numPages>100)label.textContent='Showing the first 100 pages. Download the file for the rest.';
   else label.remove();
 }catch{document.querySelector('p').textContent='Preview unavailable. Download this PDF from the Ploplet menu.'}
 </script>`
    : `<img alt="Published image" src="data:${type};base64,${data}"><script>
 const image=document.querySelector('img');
 image.onclick=()=>image.classList.toggle('zoom');
 </script>`;
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>
 body{margin:0;background:#292928;color:white;text-align:center;font:16px system-ui}
 img{display:block;width:100%;height:100dvh;object-fit:contain;cursor:zoom-in}
 img.zoom{width:auto;height:auto;min-width:150%;margin:auto;cursor:zoom-out}
 canvas{display:block;width:min(100%,960px);margin:0 auto 12px;background:white}
 </style>${content}`,
    {
      headers: {
        ...headers,
        "Content-Type": "text/html;charset=utf-8",
        "Content-Security-Policy": `default-src 'none'; sandbox allow-scripts; script-src 'unsafe-inline' ${pdf ? origin + "/pdf.min.mjs " + origin + "/pdf.worker.min.mjs" : ""}; worker-src blob:; style-src 'unsafe-inline'; img-src data:; frame-ancestors ${parent}; base-uri 'none'; form-action 'none'`,
      },
    },
  );
}

export type Range = { offset: number; length: number };

/** Reads a single "bytes=a-b" range. Returns null for a full response. */
export function byteRange(header: string | null, size: number): Range | null {
  const m = header?.match(/^bytes=(\d*)-(\d*)$/);
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return start <= end ? { offset: start, length: end - start + 1 } : null;
}

// Video plays from its own URL so the browser can request byte ranges.
export function video(
  body: BodyInit | null,
  type: string,
  size: number,
  range: Range | null,
  dest: string | null,
  self: string,
  parent: string,
) {
  const headers = {
    Vary: "Accept, Sec-Fetch-Dest, Range",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  };
  if (dest === "video")
    return new Response(body, {
      status: range ? 206 : 200,
      headers: {
        ...headers,
        "Content-Type": type,
        "Accept-Ranges": "bytes",
        "Content-Length": String(range ? range.length : size),
        ...(range && {
          "Content-Range": `bytes ${range.offset}-${range.offset + range.length - 1}/${size}`,
        }),
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  if (dest !== "iframe") return new Response(null, { status: 404 });
  const src = self.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>
 body{margin:0;background:#111;display:grid;place-items:center;height:100dvh}
 video{max-width:100%;max-height:100dvh}
 </style><video controls playsinline preload="metadata" src="${src}"></video>`,
    {
      headers: {
        ...headers,
        "Content-Type": "text/html;charset=utf-8",
        "Content-Security-Policy": `default-src 'none'; sandbox; style-src 'unsafe-inline'; media-src ${new URL(self).origin}; frame-ancestors ${parent}; base-uri 'none'; form-action 'none'`,
      },
    },
  );
}
