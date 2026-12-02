/** 结果区的尺寸与断点常量。UI、宽度持久化与布局共用同一份，避免两边各写一个数字。 */

/** 默认宽度占窗口比例（计划建议 40%）。 */
export const RESULT_PANEL_DEFAULT_FRACTION = 0.4;
/** 最小像素宽度。 */
export const RESULT_PANEL_MIN_PX = 360;
/** 宽度占窗口比例的合法区间（计划：30%–65%）。 */
export const RESULT_PANEL_MIN_FRACTION = 0.3;
export const RESULT_PANEL_MAX_FRACTION = 0.65;
/** 窄于此宽度时结果区从「并排」退化为「对话 / 结果」二选一。 */
export const RESULT_PANEL_NARROW_BREAKPOINT = 1024;

export const RESULT_PANEL_WIDTH_STORAGE_KEY = "astravia-result-panel-width";
export const RESULT_PANEL_OPEN_STORAGE_KEY = "astravia-result-panel-open";
export const RESULT_PANEL_SELECTION_STORAGE_PREFIX = "astravia-result-panel-selection:";
