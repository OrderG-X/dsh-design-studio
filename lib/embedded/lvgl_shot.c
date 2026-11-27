/**
 * 设计台：在电脑上把 LVGL 界面画成一张 BMP（compare_design 用，不进固件）。
 * LVGL 8.x / 9.x 都能编：自己建一个显示、整屏渲染进内存，再存成 24 位 BMP。
 *
 *   shot <宽> <高> <输出.bmp> <屏> [状态]
 *
 * 界面那边要有 ui_init() 和 ui_dev_show(屏, 状态)（HANDOFF.md 里约定的，写在 ui/tools/ui_dev.c）。
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>

#ifdef LV_LVGL_H_INCLUDE_SIMPLE
#include "lvgl.h"
#else
#include "lvgl/lvgl.h"
#endif

void ui_init(void);
void ui_dev_show(const char * screen, const char * state);

static int W, H;
static uint8_t * rgb; /* W×H×3，R G B */
static int bad_format = -1; /* 解不了的颜色格式（单色、索引色这些）：不出图，说清楚 */

static void put(int x, int y, uint8_t r, uint8_t g, uint8_t b)
{
    if(x < 0 || y < 0 || x >= W || y >= H) return;
    uint8_t * p = rgb + ((size_t)y * W + x) * 3;
    p[0] = r; p[1] = g; p[2] = b;
}

#if LVGL_VERSION_MAJOR >= 9
static void flush(lv_display_t * d, const lv_area_t * a, uint8_t * px)
{
    lv_color_format_t cf = lv_display_get_color_format(d);
    int32_t w = lv_area_get_width(a);
    uint32_t stride = lv_draw_buf_width_to_stride(w, cf);
    uint32_t size = lv_color_format_get_size(cf);
    /* RGB565_SWAPPED（SPI 屏常用，高低字节换过）：9.x 后来才有这个名字，按数值认，老版本也编得过 */
    int swapped = (int)cf == 0x1B;
    for(int32_t y = a->y1; y <= a->y2; y++) {
        const uint8_t * row = px + (size_t)(y - a->y1) * stride;
        for(int32_t x = a->x1; x <= a->x2; x++) {
            const uint8_t * c = row + (size_t)(x - a->x1) * size;
            if(cf == LV_COLOR_FORMAT_RGB565 || swapped) {
                uint16_t v = swapped ? (uint16_t)((c[0] << 8) | c[1]) : (uint16_t)(c[0] | (c[1] << 8));
                uint8_t r = (v >> 11) & 0x1F, g = (v >> 5) & 0x3F, b = v & 0x1F;
                put(x, y, (uint8_t)((r * 527 + 23) >> 6), (uint8_t)((g * 259 + 33) >> 6), (uint8_t)((b * 527 + 23) >> 6));
            }
            else if(cf == LV_COLOR_FORMAT_RGB888 || cf == LV_COLOR_FORMAT_XRGB8888 || cf == LV_COLOR_FORMAT_ARGB8888) put(x, y, c[2], c[1], c[0]); /* LVGL 存的是 B G R (A) */
            else if(cf == LV_COLOR_FORMAT_L8) put(x, y, c[0], c[0], c[0]);
            else { bad_format = (int)cf; y = a->y2; break; }
        }
    }
    lv_display_flush_ready(d);
}
#else
static void flush(lv_disp_drv_t * drv, const lv_area_t * a, lv_color_t * px)
{
    for(int32_t y = a->y1; y <= a->y2; y++) {
        for(int32_t x = a->x1; x <= a->x2; x++) {
            uint32_t c = lv_color_to32(*px++);
            put(x, y, (uint8_t)(c >> 16), (uint8_t)(c >> 8), (uint8_t)c);
        }
    }
    lv_disp_flush_ready(drv);
}
#endif

static int save_bmp(const char * file)
{
    FILE * f = fopen(file, "wb");
    if(!f) return 0;
    uint32_t row = (uint32_t)((W * 3 + 3) & ~3);
    uint32_t data = row * (uint32_t)H, total = 54 + data;
    uint8_t h[54] = { 'B', 'M' };
    #define LE32(o, v) do { h[o] = (uint8_t)(v); h[o + 1] = (uint8_t)((v) >> 8); h[o + 2] = (uint8_t)((v) >> 16); h[o + 3] = (uint8_t)((v) >> 24); } while(0)
    LE32(2, total); LE32(10, 54u); LE32(14, 40u); LE32(18, (uint32_t)W); LE32(22, (uint32_t)H);
    h[26] = 1; h[28] = 24; LE32(34, data);
    fwrite(h, 1, 54, f);
    uint8_t * line = calloc(1, row);
    for(int y = H - 1; y >= 0; y--) { /* BMP 从下往上存，一行 B G R */
        const uint8_t * p = rgb + (size_t)y * W * 3;
        for(int x = 0; x < W; x++) { line[x * 3] = p[x * 3 + 2]; line[x * 3 + 1] = p[x * 3 + 1]; line[x * 3 + 2] = p[x * 3]; }
        fwrite(line, 1, row, f);
    }
    free(line);
    return fclose(f) == 0;
}

int main(int argc, char ** argv)
{
    if(argc < 5) { fprintf(stderr, "用法：shot 宽 高 输出.bmp 屏 [状态]\n"); return 2; }
    W = atoi(argv[1]); H = atoi(argv[2]);
    if(W <= 0 || H <= 0 || W > 4096 || H > 4096) { fprintf(stderr, "尺寸不对：%s×%s\n", argv[1], argv[2]); return 2; }
    rgb = calloc((size_t)W * H, 3);

    lv_init();
#if LVGL_VERSION_MAJOR >= 9
    lv_display_t * d = lv_display_create(W, H);
    lv_color_format_t cf = lv_display_get_color_format(d);
    uint32_t bytes = lv_draw_buf_width_to_stride(W, cf) * (uint32_t)H;
    void * buf = malloc(bytes + 64);
    void * aligned = (void *)(((uintptr_t)buf + 63) & ~(uintptr_t)63);
    lv_display_set_buffers(d, aligned, NULL, bytes, LV_DISPLAY_RENDER_MODE_FULL);
    lv_display_set_flush_cb(d, flush);
#else
    static lv_disp_draw_buf_t dbuf;
    static lv_disp_drv_t drv;
    lv_color_t * buf = malloc(sizeof(lv_color_t) * (size_t)W * H);
    lv_disp_draw_buf_init(&dbuf, buf, NULL, (uint32_t)W * H);
    lv_disp_drv_init(&drv);
    drv.hor_res = (lv_coord_t)W;
    drv.ver_res = (lv_coord_t)H;
    drv.flush_cb = flush;
    drv.draw_buf = &dbuf;
    drv.full_refresh = 1;
    lv_disp_drv_register(&drv);
#endif

    ui_init();
    ui_dev_show(argv[4], argc > 5 ? argv[5] : "");
    /* 让切屏动画、定时器走完（按 10 毫秒一拍走 1.5 秒） */
    for(int i = 0; i < 150; i++) { lv_tick_inc(10); lv_timer_handler(); }
    lv_refr_now(NULL);

    if(bad_format >= 0) { printf("DSH_UNSUPPORTED_FORMAT 0x%02X\n", bad_format); return 4; }
    if(!save_bmp(argv[3])) { fprintf(stderr, "存不了图：%s\n", argv[3]); return 3; }
    printf("DSH_SHOT_OK %dx%d\n", W, H);
    return 0;
}
