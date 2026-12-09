/** 渲染层纯工具：图标、体积格式、工作台沙箱文档拼装。 */

import { createLocalFileUrl } from "@/shared/file-protocol.js";
import type { LibraryFileKind, LibraryNodeDto } from "@/shared/library-ipc.js";

export function kindFromPath(path: string): LibraryFileKind | undefined {
	const extension = path
		.split(/[\\/.]/)
		.pop()
		?.toLowerCase();
	if (extension === "html" || extension === "htm") return "html";
	if (extension === "csv") return "csv";
	if (extension === "md" || extension === "markdown") return "md";
	if (extension === "txt" || extension === "log") return "txt";
	if (extension === "pdf") return "pdf";
	if (["doc", "docx"].includes(extension ?? "")) return "word";
	if (["xls", "xlsx"].includes(extension ?? "")) return "excel";
	if (["png", "jpg", "jpeg", "gif", "webp", "svg", "ico"].includes(extension ?? "")) return "image";
	if (["mp3", "wav", "mp4", "mov", "webm"].includes(extension ?? "")) return "media";
	if (
		["py", "js", "jsx", "ts", "tsx", "java", "go", "rs", "c", "cpp", "h", "css", "scss", "vue", "svelte"].includes(
			extension ?? "",
		)
	)
		return "code";
	return "other";
}

export function kindIcon(kind: LibraryFileKind | undefined, type: LibraryNodeDto["type"]): string {
	if (type === "directory") return "icon-[solar--folder-linear]";
	switch (kind) {
		case "html":
			return "icon-[mdi--language-html5]";
		case "csv":
			return "icon-[solar--table-linear]";
		case "md":
			return "icon-[mdi--language-markdown]";
		case "txt":
			return "icon-[solar--file-text-linear]";
		case "pdf":
			return "icon-[mdi--file-pdf-box]";
		case "word":
			return "icon-[mdi--file-word-box]";
		case "excel":
			return "icon-[mdi--file-excel-box]";
		case "image":
			return "icon-[solar--gallery-linear]";
		case "media":
			return "icon-[solar--play-circle-linear]";
		case "code":
			return "icon-[mdi--code-braces]";
		default:
			return "icon-[solar--file-linear]";
	}
}

export function formatBytes(size: number | undefined): string {
	if (size === undefined) return "";
	if (size < 1024) return `${size} B`;
	if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
	return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * 构造工作台 iframe 文档。
 *
 * - 沙箱 iframe 没有 allow-same-origin，页面拿不到宿主 DOM / IPC；
 * - 只注入一个 officeBuddy.workbench 门面，经 postMessage 由宿主转发到主进程；
 * - 主进程按 token 校验表名，页面无法指定任意文件路径；
 * - CSP 关闭外联网络请求，只允许同目录的本地静态资源。
 */
export function buildWorkbenchDocument(html: string, token: string, htmlPath: string): string {
	const baseUrl = createLocalFileUrl(htmlPath.slice(0, htmlPath.lastIndexOf("/") + 1));
	const bridge = `<script>(function(){
var token=${JSON.stringify(token)},seq=0,pending={},listeners=[];
window.addEventListener('message',function(e){
var d=e.data;
if(!d||d.__obWorkbench!==true||d.token!==token)return;
if(d.__obWorkbenchDataChanged===true){listeners.forEach(function(fn){try{fn();}catch(_){}});return;}
var p=pending[d.id];if(!p)return;delete pending[d.id];
if(d.ok)p.resolve(d.value);else p.reject(new Error(d.error||'workbench call failed'));
});
function call(method,args){return new Promise(function(resolve,reject){var id='c'+(++seq);pending[id]={resolve:resolve,reject:reject};parent.postMessage({__obWorkbench:true,token:token,id:id,method:method,args:args},'*');});}
window.officeBuddy={workbench:{
readData:function(table){return call('readData',{table:table});},
writeData:function(table,rows){return call('writeData',{table:table,rows:rows});},
refresh:function(){return call('refresh',{});},
openSource:function(file){return call('openSource',{file:file});},
onDataChanged:function(fn){listeners.push(fn);return function(){listeners=listeners.filter(function(x){return x!==fn;});};}
}};
})();</script>`;
	const csp =
		"default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' astravia-file:; style-src 'unsafe-inline' astravia-file: data:; img-src astravia-file: data: blob:; font-src astravia-file: data:; connect-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; base-uri astravia-file:";
	const head = `<meta charset="utf-8"><base href="${baseUrl}"><meta http-equiv="Content-Security-Policy" content="${csp}">${bridge}`;
	const headMatch = /<head[^>]*>/i.exec(html);
	if (headMatch) {
		const index = headMatch.index + headMatch[0].length;
		return `${html.slice(0, index)}${head}${html.slice(index)}`;
	}
	return `<!doctype html><html><head>${head}</head><body>${html}</body></html>`;
}

/** 工作台桥接消息标记，宿主侧据此识别 iframe 请求。 */
export const WORKBENCH_MESSAGE_MARK = "__obWorkbench";
