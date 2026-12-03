/**
 * 生成「表格预览/编辑」验收用测试工作簿（exceljs 版）。
 *
 * 覆盖预览与编辑里最容易出问题的结构：
 *  - 合并标题、冻结首行、自定义列宽、自动筛选
 *  - 表头加粗 + 底色 + 边框（样式往返）
 *  - 长中文文本溢出窄列
 *  - 数字格式：千分位、4 位小数、百分比、负数、超长数字
 *  - 公式：SUM / AVERAGE / 跨表引用 / COUNTA
 *  - 多个工作表（明细 / 数字格式 / 汇总）
 *
 * 用法：node generate-test-xlsx.mjs [输出路径]
 */
import { writeFileSync } from "node:fs";
import ExcelJS from "exceljs";

const OUT = process.argv[2] ?? "表格编辑测试.xlsx";

const workbook = new ExcelJS.Workbook();
workbook.creator = "officeBuddy 预览验收";
workbook.created = new Date();

const HEADER_FILL = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8EEF7" } };
const HEADER_BORDER = {
	top: { style: "thin", color: { argb: "FFB4C6E7" } },
	left: { style: "thin", color: { argb: "FFB4C6E7" } },
	bottom: { style: "thin", color: { argb: "FFB4C6E7" } },
	right: { style: "thin", color: { argb: "FFB4C6E7" } },
};

function styleHeaderRow(row) {
	row.height = 22;
	row.eachCell((cell) => {
		cell.font = { bold: true, size: 11 };
		cell.fill = HEADER_FILL;
		cell.border = HEADER_BORDER;
		cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
	});
}

// ---------------- 明细表 ----------------
const detail = workbook.addWorksheet("明细", {
	views: [{ state: "frozen", ySplit: 2 }],
	pageSetup: { orientation: "landscape" },
});
detail.columns = [
	{ width: 12 },
	{ width: 14 },
	{ width: 30 },
	{ width: 34 },
	{ width: 15 },
	{ width: 9 },
	{ width: 10 },
	{ width: 42 },
];

detail.mergeCells("A1:H1");
detail.getCell("A1").value = "2026 年客户拜访与签约台账（测试文件）";
detail.getCell("A1").font = { bold: true, size: 14 };
detail.getCell("A1").alignment = { horizontal: "center", vertical: "middle" };
detail.getRow(1).height = 28;

const header = ["日期", "部门", "客户名称", "项目名称", "金额(元)", "占比", "增长率", "备注"];
detail.getRow(2).values = header;
styleHeaderRow(detail.getRow(2));

const departments = ["华东销售部", "华北销售部", "华南销售部", "解决方案中心", "交付服务部"];
const clients = [
	"浪潮软件股份有限公司",
	"中国移动通信集团山东有限公司",
	"国网山东省电力公司信息通信公司",
	"海尔智家股份有限公司",
	"青岛海信网络科技股份有限公司",
];
const projects = [
	"2026 年财务共享平台升级改造项目",
	"数据中台二期建设与运维服务",
	"集团级预算管理系统实施",
	"客户经营分析平台 POC 验证",
	"信创环境适配与性能优化专项",
];
const notes = [
	"应收账款坏账计提比例上调，需与客户对账后确认最终回款计划",
	"",
	"含销售、管理、研发、财务四项期间费用，按新准则重分类",
	"研发投入强度维持行业高位，本季度新增 12 人",
	"费用压降主要来自销售端差旅与外委服务",
];

const ROW_COUNT = 40;
const FIRST = 3;
const LAST = FIRST + ROW_COUNT - 1;
const TOTAL = LAST + 2;

for (let index = 0; index < ROW_COUNT; index += 1) {
	const rowNumber = FIRST + index;
	detail.getCell(`A${rowNumber}`).value = new Date(2026, index % 12, (index % 27) + 1);
	detail.getCell(`A${rowNumber}`).numFmt = "yyyy-mm-dd";
	detail.getCell(`B${rowNumber}`).value = departments[index % departments.length];
	detail.getCell(`C${rowNumber}`).value = clients[index % clients.length];
	detail.getCell(`D${rowNumber}`).value = projects[index % projects.length];
	detail.getCell(`E${rowNumber}`).value = Math.round((280000 + index * 13750.35) * 100) / 100;
	detail.getCell(`E${rowNumber}`).numFmt = "#,##0.00";
	detail.getCell(`F${rowNumber}`).value = { formula: `E${rowNumber}/$E$${TOTAL}` };
	detail.getCell(`F${rowNumber}`).numFmt = "0.0%";
	detail.getCell(`G${rowNumber}`).value = Math.round(((index % 7) - 2) * 137) / 100000;
	detail.getCell(`G${rowNumber}`).numFmt = "0.00%";
	detail.getCell(`H${rowNumber}`).value = notes[index % notes.length];
	detail.getCell(`H${rowNumber}`).alignment = { wrapText: false, vertical: "middle" };
}

detail.getCell(`A${TOTAL}`).value = "合计";
detail.getCell(`A${TOTAL}`).font = { bold: true };
detail.getCell(`E${TOTAL}`).value = { formula: `SUM(E${FIRST}:E${LAST})` };
detail.getCell(`E${TOTAL}`).numFmt = "#,##0.00";
detail.getCell(`E${TOTAL}`).font = { bold: true };
detail.getCell(`G${TOTAL}`).value = { formula: `AVERAGE(G${FIRST}:G${LAST})` };
detail.getCell(`G${TOTAL}`).numFmt = "0.00%";

detail.getCell(`A${TOTAL + 1}`).value = "平均值";
detail.getCell(`E${TOTAL + 1}`).value = { formula: `AVERAGE(E${FIRST}:E${LAST})` };
detail.getCell(`E${TOTAL + 1}`).numFmt = "#,##0.00";
detail.autoFilter = { from: "A2", to: `H${LAST}` };

// ---------------- 数字格式表 ----------------
const formats = workbook.addWorksheet("数字格式", { views: [{ state: "frozen", ySplit: 1 }] });
formats.columns = [{ width: 18 }, { width: 14 }, { width: 14 }, { width: 14 }, { width: 46 }];
formats.mergeCells("A1:E1");
formats.getCell("A1").value = "数字格式与溢出对照（B/C/D 列统一 4 位小数）";
formats.getCell("A1").font = { bold: true, size: 13 };
formats.getCell("A1").alignment = { horizontal: "center" };
formats.getRow(1).height = 26;

formats.getRow(2).values = ["指标", "2026H1", "2025H1", "变动", "说明"];
styleHeaderRow(formats.getRow(2));

const formatRows = [
	["营业收入(亿元)", 43.6963, 46.9488, -3.2525, "较年初下降 7.44%，主要受项目验收节奏影响"],
	["毛利率", 0.36211, 0.31688, 0.045283, "提升 4.53 个百分点，是本期最大改善项"],
	["销售费用率", 0.170975, 0.206284, -0.03531, "含销售、管理、研发、财务费用四项"],
	["研发费用率", 0.25296, 0.16816, 0.084805, "研发投入强度维持行业高位"],
	["净利率", -0.3444, -0.36913, 0.02473, "仍处亏损区间，半年度口径亏损收窄 0.23 个百分点"],
	["应收账款周转天数", 215, 263, -0.0488, "应收账款坏账计提为主"],
	["存货周转天数", 88, 91.7, -0.0404, "备货节奏与交付周期同步调整"],
	["资产负债率", 0.4665, 0.5407, -0.07423, "杠杆水平适中，无有息负债压力"],
	["股本(亿股)", 3.4963, 3.4963, 0, "超长小数：验证列宽不被内容撑开"],
	["极端数值", 1234567.891, 0.000123, -98765.4321, "千分位/极小值/大负数同表并列"],
];
for (const [offset, values] of formatRows.entries()) {
	const rowNumber = 3 + offset;
	formats.getRow(rowNumber).values = values;
	for (const column of ["B", "C", "D"]) {
		formats.getCell(`${column}${rowNumber}`).numFmt = "#,##0.0000";
	}
}

formats.getCell("A14").value = "一段很长的中文文本放在窄列里，用于验证文本溢出是否会挤动相邻列或撑开行高";
formats.getCell("A14").font = { color: { argb: "FFC00000" } };
formats.getCell("B14").value = "短";
formats.getCell("C14").value = "短";
formats.getCell("D14").value = "短";
formats.getCell("E14").value = "长文本左侧单元格：溢出不换行";

// ---------------- 汇总表（跨表引用） ----------------
const summary = workbook.addWorksheet("汇总");
summary.columns = [{ width: 18 }, { width: 22 }, { width: 26 }];
summary.getRow(1).values = ["汇总项", "取值", "公式来源"];
styleHeaderRow(summary.getRow(1));
summary.getRow(2).values = ["营业收入合计", null, "明细!E3:E5"];
summary.getCell("B2").value = { formula: "明细!E3+明细!E4+明细!E5" };
summary.getCell("B2").numFmt = "#,##0.00";
summary.getRow(3).values = ["平均增长率", null, `明细!G${TOTAL}`];
summary.getCell("B3").value = { formula: `明细!G${TOTAL}` };
summary.getCell("B3").numFmt = "0.00%";
summary.getRow(4).values = ["明细行数", null, "COUNTA(明细!B3:B42)"];
summary.getCell("B4").value = { formula: `COUNTA(明细!B${FIRST}:B${LAST})` };
summary.getCell("B4").numFmt = "0";
summary.getCell("A6").value = "验证要点";
summary.getCell("A6").font = { bold: true };
summary.getCell("A7").value = "1. 双击任意单元格进入编辑，观察表格是否整体位移";
summary.getCell("A8").value = "2. 输入文字/换行，确认编辑框位置与单元格对齐";
summary.getCell("A9").value = "3. 按 Esc 退出编辑，确认滚动位置未跳动";
summary.getCell("A10").value = "4. 修改后 Ctrl/Cmd+S 保存，确认公式与样式保留";

const buffer = await workbook.xlsx.writeBuffer();
writeFileSync(OUT, Buffer.from(buffer));
console.log(`written: ${OUT} (${buffer.byteLength} bytes)`);