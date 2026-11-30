// Absturz-Bildschirm (Diagnose): Statt beim CPU-Ausnahmefehler schwarz einzufrieren, zeigt der DS
// Ausnahmeart, Register, Stack und den zuletzt aktiven Patch-Teil an. Ein Screenshot reicht zur Analyse.
//
// Das Spiel (NitroSDK 4.2) hat einen eigenen Ausnahme-Handler (0x0209C6D8, eingetragen bei 0x027FFD9C).
// Er sichert den Kontext nach 0x020E4E44 und ruft – falls gesetzt – den Benutzer-Handler
// [0x020E4E20](kontext, [0x020E4E1C]) im System-Modus auf; danach hängt er für immer (= schwarzes Bild).
// Kontext (OSContext): +0 CPSR, +4..+0x34 R0..R12, +0x38 SP, +0x3C LR, +0x40 PC+4, +0x74 CPSR im Handler.
#include "game.h"

#define EXC_USER_HANDLER (*(volatile u32 *)0x020E4E20)
#define EXC_USER_ARG     (*(volatile u32 *)0x020E4E1C)
#define EXC_DEBUGGER     (*(volatile u32 *)0x020E4E18)

volatile u32 g_crumb;              // zuletzt betretener Patch-Teil (siehe crumb-Nummern in net.c/vwm.c)
u32 crash_frame(void);

#define W 256
#define VRAM ((volatile u16 *)0x06800000)
#define BG   0x2884                  // dunkelblau (BGR555)
#define FG   0x7FFF
#define HI   0x03FF                  // gelb

// 3x5-Schrift: je Zeichen 15 Bit, Zeile für Zeile von oben, Bit 14 = links oben
static const char CH[] = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ:.+-";
static const u16 FONT[] = {
    0x7B6F,0x2C97,0x73E7,0x73CF,0x5BC9,0x79CF,0x79EF,0x7292,0x7BEF,0x7BCF,
    0x2BED,0x6BAE,0x3923,0x6B6E,0x79E7,0x79E4,0x396B,0x5BED,0x7497,0x126A,
    0x5BAD,0x4927,0x5FED,0x6B6D,0x2B6A,0x6BA4,0x2B73,0x6BAD,0x388E,0x7492,
    0x5B6F,0x5B6A,0x5BFD,0x5AAD,0x5A92,0x72A7,0x0410,0x0002,0x05D0,0x01C0,
};
static void glyph(u32 x, u32 y, char c, u16 col) {
    u32 i = 0; while (CH[i] && CH[i] != c) i++;
    if (!CH[i]) return;                                   // Leerzeichen
    u16 f = FONT[i];
    for (u32 r = 0; r < 5; r++) for (u32 k = 0; k < 3; k++) if (f & (1u << (14 - r * 3 - k)))
        for (u32 dy = 0; dy < 2; dy++) for (u32 dx = 0; dx < 2; dx++) VRAM[(y + r * 2 + dy) * W + x + k * 2 + dx] = col;
}
static u32 cx, cy;
static void puts_(const char *s, u16 col) { while (*s) { glyph(cx, cy, *s++, col); cx += 8; } }
static void hex(u32 v, u16 col) {
    char b[9]; for (int i = 7; i >= 0; i--) { b[i] = "0123456789ABCDEF"[v & 15]; v >>= 4; } b[8] = 0; puts_(b, col);
}
static void nl(void) { cx = 4; cy += 12; }
static int ram_ok(u32 a) { return (a >= 0x02000000 && a < 0x023FFFE0) || (a >= 0x027C0000 && a < 0x027C3FE0); }

static void on_exception(u32 ctxp, u32 arg) {
    (void)arg;
    const u32 *c = (const u32 *)ctxp;
    *(volatile u32 *)0x04000304 = 0x8003;         // POWCNT1: LCD an, 2D-Engine A, A oben
    *(volatile u8 *)0x04000240 = 0x80;            // VRAM A -> LCDC (0x06800000)
    *(volatile u32 *)0x0400006C = 0;              // Master-Helligkeit normal (Spiel hat evtl. abgeblendet)
    *(volatile u32 *)0x04000000 = 0x00020000;     // Anzeige: VRAM A als Bild
    for (u32 i = 0; i < W * 192; i++) VRAM[i] = BG;
    cx = 4; cy = 4;
    u32 mode = c[0x74 / 4] & 31;
    puts_("RORM ABSTURZ R16D ", HI); puts_(mode == 0x17 ? "ABORT" : mode == 0x1B ? "UNDEF" : "EXC", HI); nl();
    puts_("PC+4 ", FG); hex(c[0x40 / 4], HI); puts_(" LR ", FG); hex(c[0x3C / 4], HI); nl();
    puts_("SP ", FG); hex(c[0x38 / 4], FG); puts_(" PSR ", FG); hex(c[0], FG); nl();
    puts_("TEIL ", FG); hex(g_crumb, HI); puts_(" BILD ", FG); hex(crash_frame(), FG); nl();
    for (u32 r = 0; r < 13; r += 2) {
        char n[5] = {'R', (char)('0' + (r % 10)), ' ', ' ', 0};
        if (r >= 10) { n[1] = '1'; n[2] = (char)('0' + r - 10); }
        puts_(n, FG); hex(c[1 + r], FG);
        if (r + 1 < 13) { char m[5] = {' ', 'R', (char)('0' + ((r + 1) % 10)), ' ', 0}; if (r + 1 >= 10) { m[2] = '1'; m[3] = (char)('0' + r + 1 - 10); }
            puts_(m, FG); hex(c[2 + r], FG); }
        nl();
    }
    u32 sp = c[0x38 / 4];
    puts_("STACK", HI); nl();
    for (u32 i = 0; i < 12; i++) {
        u32 a = sp + i * 4;
        hex(ram_ok(a) ? *(const u32 *)a : 0xDEADDEAD, FG); puts_(i % 3 == 2 ? "" : " ", FG);
        if (i % 3 == 2) nl();
    }
    for (;;) { }
}

// jeden Frame aufrufen (billig): Handler eintragen, solange kein Debugger aktiv ist
void crash_install(void) {
    if (!EXC_DEBUGGER) { EXC_USER_ARG = 0; EXC_USER_HANDLER = (u32)on_exception; }
}

// ---- Stack-Messung (Diagnose) ----
// DTCM 0x027C0000: Daten bis 0x027C0EC0, darüber der Hauptstack (System-Modus) bis 0x027C3B80,
// darüber 1 KB IRQ-Stack (0x027C3B80..0x027C3F80), dann 64 B Supervisor-Stack (crt0 0x02000818..).
// Einmal mit Muster füllen, dann regelmäßig nachsehen, wie tief das Muster überschrieben wurde.
#define IRQ_LO 0x027C3B80u
#define IRQ_HI 0x027C3F40u
#define SYS_LO 0x027C0EC0u
#define PAT_I  0xA5A5A5A5u
#define PAT_S  0x5A5A5A5Au
static u8 painted;
// Prüfwerte des NitroSDK-Stackwächters (OS_CheckStack) nie überschreiben
static int magic(u32 v) { return v == 0xFDDB597Du || v == 0x7BF9DD5Bu || v == 0x597DFBD9u; }
static u32 sys_hi;
void stack_paint(void) {
    if (painted) return;
    u32 sp; __asm__ volatile("mov %0, sp" : "=r"(sp));
    u32 o = G_OS_DISABLE_IRQ();
    for (u32 p = IRQ_LO; p < IRQ_HI; p += 4) if (!magic(*(volatile u32 *)p)) *(volatile u32 *)p = PAT_I;
    if (sp > SYS_LO + 0x400 && sp <= IRQ_LO) {
        sys_hi = sp - 0x200;
        for (u32 p = SYS_LO; p < sys_hi; p += 4) if (!magic(*(volatile u32 *)p)) *(volatile u32 *)p = PAT_S;
    }
    G_OS_RESTORE_IRQ(o);
    painted = 1;
}
// freie (nie benutzte) Bytes am unteren Ende des IRQ- bzw. Hauptstacks seit dem Füllen
u32 stack_free_irq(void) { u32 p = IRQ_LO; while (p < IRQ_HI && (*(volatile u32 *)p == PAT_I || magic(*(volatile u32 *)p))) p += 4; return painted ? p - IRQ_LO : 0xFFFF; }
u32 stack_free_sys(void) { if (!sys_hi) return 0xFFFF; u32 p = SYS_LO; while (p < sys_hi && (*(volatile u32 *)p == PAT_S || magic(*(volatile u32 *)p))) p += 4; return p - SYS_LO; }
