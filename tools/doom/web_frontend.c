/*
 * web_frontend.c — browser platform layer for doomgeneric (GPL-2.0).
 *
 * Replaces doomgeneric's i_video.c, i_input.c, i_timer.c and i_sound.c:
 *   · video : 320×200 RGBA buffer read by JavaScript after each tick
 *   · input : doom_key() / doom_mouse(), posted straight to Doom's event queue
 *   · time  : a virtual clock advanced by one tic per doom_tick() call — the
 *             page decides when, so the game never blocks waiting for time
 *   · sound : software mixer for the effects + OPL3 music (Chocolate Doom's
 *             i_oplmusic.c on the Nuked OPL3 emulator), 16-bit stereo
 *
 * doom_tick() = 1/35 s = SAMPLES_PER_TIC stereo frames and one picture.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <emscripten.h>

#include "doomtype.h"
#include "doomdef.h"
#include "doomkeys.h"
#include "doomstat.h"
#include "d_event.h"
#include "d_iwad.h"
#include "i_sound.h"
#include "i_system.h"
#include "i_video.h"
#include "m_argv.h"
#include "m_config.h"
#include "m_controls.h"
#include "m_misc.h"
#include "tables.h"
#include "w_wad.h"
#include "z_zone.h"

#include "opl.h"
#include "opl3.h"
#include "opl_queue.h"

#define EXPORT EMSCRIPTEN_KEEPALIVE
#define RATE            44100
#define SAMPLES_PER_TIC (RATE / TICRATE)     /* 1260: divides exactly */
#define SFX_CHANNELS    16

/* ── Errors / exit: reported to the page (Module.onDoomExit) ───────────────── */
EM_JS(void, js_exit, (const char *msg), { Module["onDoomExit"](msg ? UTF8ToString(msg) : ""); });

static int stopped;

/* never returns: unwinds to the JavaScript caller (ExitStatus exception) */
void web_exit(const char *msg)
{
    if (!stopped) { stopped = 1; js_exit(msg); }
    emscripten_force_exit(0);
    abort();
}

/* ── Virtual clock ─────────────────────────────────────────────────────────── */
static int vtic, slept;
int  I_GetTime(void)   { return vtic; }
int  I_GetTimeMS(void) { return vtic * 1000 / TICRATE; }
void I_Sleep(int ms)   { slept += ms; if (slept >= 28) { slept = 0; vtic++; } }
void I_WaitVBL(int n)  { (void)n; }
void I_InitTimer(void) {}

/* ── Video ─────────────────────────────────────────────────────────────────── */
byte   *I_VideoBuffer;
int     usegamma, screen_width = SCREENWIDTH, screen_height = SCREENHEIGHT;
int     screen_bpp = 32, fullscreen, aspect_ratio_correct = 1, show_diskicon, diskicon_readbytes;
int     usemouse = 1, mouse_threshold = 10, vanilla_keyboard_mapping = 0;
float   mouse_acceleration = 1.0f;
boolean screensaver_mode, screenvisible = true;
char   *video_driver = "";

static uint32_t palette[256], frame[SCREENWIDTH * SCREENHEIGHT];
static int      frame_id;

void I_InitGraphics(void)
{
    I_VideoBuffer = Z_Malloc(SCREENWIDTH * SCREENHEIGHT, PU_STATIC, NULL);
    memset(I_VideoBuffer, 0, SCREENWIDTH * SCREENHEIGHT);
}
void I_ShutdownGraphics(void) {}
void I_SetPalette(byte *p)
{
    for (int i = 0; i < 256; i++, p += 3)
        palette[i] = 0xff000000u | (gammatable[usegamma][p[2]] << 16)
                   | (gammatable[usegamma][p[1]] << 8) | gammatable[usegamma][p[0]];
}
int I_GetPaletteIndex(int r, int g, int b)
{
    int best = 0, bd = 1 << 30;
    for (int i = 0; i < 256; i++) {
        int dr = r - (int)(palette[i] & 255), dg = g - (int)((palette[i] >> 8) & 255), db = b - (int)((palette[i] >> 16) & 255);
        int d = dr * dr + dg * dg + db * db;
        if (d < bd) { bd = d; best = i; }
    }
    return best;
}
void I_FinishUpdate(void)
{
    for (int i = 0; i < SCREENWIDTH * SCREENHEIGHT; i++) frame[i] = palette[I_VideoBuffer[i]];
    frame_id++;
}
void I_ReadScreen(byte *scr) { memcpy(scr, I_VideoBuffer, SCREENWIDTH * SCREENHEIGHT); }
void I_StartFrame(void) {}
void I_StartTic(void) {}
void I_UpdateNoBlit(void) {}
void I_BeginRead(void) {}
void I_EndRead(void) {}
void I_EnableLoadingDisk(void) {}
void I_SetWindowTitle(char *t) { (void)t; }
void I_InitWindowTitle(void) {}
void I_InitWindowIcon(void) {}
void I_GraphicsCheckCommandLine(void) {}
void I_CheckIsScreensaver(void) {}
void I_SetGrabMouseCallback(grabmouse_callback_t f) { (void)f; }
void I_DisplayFPSDots(boolean on) { (void)on; }
void I_BindVideoVariables(void)
{
    M_BindVariable("use_mouse", &usemouse);
    M_BindVariable("usegamma", &usegamma);
}

/* ── OPL chip (interface of Chocolate Doom's opl.h) ────────────────────────── */
static opl3_chip             chip;
static opl_callback_queue_t *opl_queue;
static uint64_t              opl_now;                 /* µs of music played */
static int                   opl_paused;

opl_init_result_t OPL_Init(unsigned int port)
{
    (void)port;
    OPL3_Reset(&chip, RATE);
    opl_queue = OPL_Queue_Create();
    return OPL_INIT_OPL3;
}
void OPL_Shutdown(void)                    { OPL_Queue_Clear(opl_queue); }
void OPL_SetSampleRate(unsigned int rate)  { (void)rate; }
void OPL_WriteRegister(int reg, int value) { OPL3_WriteRegBuffered(&chip, reg, value); }
void OPL_SetCallback(uint64_t us, opl_callback_t cb, void *data) { OPL_Queue_Push(opl_queue, cb, data, opl_now + us); }
void OPL_AdjustCallbacks(float factor)     { OPL_Queue_AdjustCallbacks(opl_queue, opl_now, factor); }
void OPL_ClearCallbacks(void)              { OPL_Queue_Clear(opl_queue); }
void OPL_Lock(void)                        {}
void OPL_Unlock(void)                      {}
void OPL_SetPaused(int paused)             { opl_paused = paused; }
void OPL_InitRegisters(int opl3)
{
    if (opl3) OPL_WriteRegister(OPL_REG_NEW, 1);
    for (int bank = 0; bank <= (opl3 ? 0x100 : 0); bank += 0x100) {
        for (int r = 0x20; r <= 0xf5; r++)
            OPL_WriteRegister(r | bank, r >= OPL_REGS_LEVEL && r <= OPL_REGS_LEVEL + OPL_NUM_OPERATORS ? 0x3f : 0);
    }
    OPL_WriteRegister(OPL_REG_WAVEFORM_ENABLE, 0x20);
    OPL_WriteRegister(OPL_REG_FM_MODE, 0x40);
}

/* ── Sound effects ─────────────────────────────────────────────────────────── */
typedef struct {
    const byte *data;                                 /* 8-bit unsigned samples */
    uint32_t    len, pos, step;                       /* pos, step: 16.16 */
    int         left, right;
} chan_t;
static chan_t  chans[SFX_CHANNELS];
static boolean sfx_prefix;
static int16_t audio[SAMPLES_PER_TIC * 2];

int   snd_samplerate = RATE, snd_cachesize = 64 << 20, snd_maxslicetime_ms = 28;
int   snd_musicdevice = SNDDEVICE_SB, snd_sfxdevice = SNDDEVICE_SB;
char *snd_musiccmd = "";
extern music_module_t music_opl_module;
extern char *snd_dmxoption;

void I_InitSound(boolean use_sfx_prefix) { sfx_prefix = use_sfx_prefix; }
void I_ShutdownSound(void) {}
void I_UpdateSound(void) {}
void I_PrecacheSounds(sfxinfo_t *s, int n) { (void)s; (void)n; }
void I_BindSoundVariables(void) {}
int  I_GetSfxLumpNum(sfxinfo_t *sfx)
{
    char name[9];
    while (sfx->link) sfx = sfx->link;
    M_snprintf(name, sizeof name, sfx_prefix ? "ds%s" : "%s", sfx->name);
    return W_CheckNumForName(name);
}
void I_UpdateSoundParams(int c, int vol, int sep)
{
    if (c < 0 || c >= SFX_CHANNELS) return;
    if (vol < 0) vol = 0; else if (vol > 127) vol = 127;
    if (sep < 0) sep = 0; else if (sep > 254) sep = 254;
    chans[c].left  = (254 - sep) * vol / 127;
    chans[c].right = sep * vol / 127;
}
int I_StartSound(sfxinfo_t *sfx, int c, int vol, int sep)
{
    if (c < 0 || c >= SFX_CHANNELS || sfx->lumpnum < 0) return -1;
    uint32_t size = W_LumpLength(sfx->lumpnum);
    byte    *d    = W_CacheLumpNum(sfx->lumpnum, PU_STATIC);     /* kept: played from the zone */
    if (size < 8 || d[0] != 3 || d[1] != 0) return -1;
    uint32_t rate = d[2] | (d[3] << 8);
    uint32_t len  = d[4] | (d[5] << 8) | (d[6] << 16) | ((uint32_t)d[7] << 24);
    if (len > size - 8 || len <= 48 || !rate) return -1;
    I_UpdateSoundParams(c, vol, sep);
    chans[c].data = d + 24;                                      /* DMX: 16 padding bytes each side */
    chans[c].len  = len - 32;
    chans[c].pos  = 0;
    chans[c].step = (uint32_t)(((uint64_t)rate << 16) / RATE);
    return c;
}
void    I_StopSound(int c)      { if (c >= 0 && c < SFX_CHANNELS) chans[c].data = NULL; }
boolean I_SoundIsPlaying(int c) { return c >= 0 && c < SFX_CHANNELS && chans[c].data != NULL; }

/* ── Music ─────────────────────────────────────────────────────────────────── */
static boolean music_ok;
void  I_InitMusic(void)                      { snd_dmxoption = "-opl3"; music_ok = W_CheckNumForName("GENMIDI") >= 0 && music_opl_module.Init(); }
void  I_ShutdownMusic(void)                  {}
void  I_SetMusicVolume(int v)                { if (music_ok) music_opl_module.SetMusicVolume(v); }
void  I_PauseSong(void)                      { if (music_ok) music_opl_module.PauseMusic(); }
void  I_ResumeSong(void)                     { if (music_ok) music_opl_module.ResumeMusic(); }
void *I_RegisterSong(void *data, int len)    { return music_ok ? music_opl_module.RegisterSong(data, len) : NULL; }
void  I_UnRegisterSong(void *h)              { if (music_ok) music_opl_module.UnRegisterSong(h); }
void  I_PlaySong(void *h, boolean loop)      { if (music_ok && h) music_opl_module.PlaySong(h, loop); }
void  I_StopSong(void)                       { if (music_ok) music_opl_module.StopSong(); }
boolean I_MusicIsPlaying(void)               { return music_ok && music_opl_module.MusicIsPlaying(); }

/* one tic of audio: music events are applied every 32 samples (0.7 ms) */
static void mix(void)
{
    static uint32_t frac;
    static int dcl, dcr;                  /* running mean ×2048: OPL waveforms are not centred */
    for (int i = 0; i < SAMPLES_PER_TIC; i++) {
        if ((i & 31) == 0 && music_ok && !opl_paused) {
            while (!OPL_Queue_IsEmpty(opl_queue) && OPL_Queue_Peek(opl_queue) <= opl_now) {
                opl_callback_t cb; void *data;
                if (!OPL_Queue_Pop(opl_queue, &cb, &data)) break;
                cb(data);
            }
            frac += 32 * 1000000u % RATE;
            opl_now += 32 * 1000000u / RATE + frac / RATE;
            frac %= RATE;
        }
        int16_t m[2] = { 0, 0 };
        if (music_ok) OPL3_GenerateResampled(&chip, m);
        dcl += m[0] - (dcl >> 11);
        dcr += m[1] - (dcr >> 11);
        int l = (m[0] - (dcl >> 11)) * 2, r = (m[1] - (dcr >> 11)) * 2;
        for (int c = 0; c < SFX_CHANNELS; c++) {
            chan_t *ch = &chans[c];
            if (!ch->data) continue;
            uint32_t p = ch->pos >> 16;
            if (p + 1 >= ch->len) { ch->data = NULL; continue; }
            int f = (ch->pos >> 8) & 255;
            int s = (ch->data[p] - 128) * (256 - f) + (ch->data[p + 1] - 128) * f;   /* ±32768 */
            l += (s * ch->left) >> 9;
            r += (s * ch->right) >> 9;
            ch->pos += ch->step;
        }
        audio[i * 2]     = l > 32767 ? 32767 : l < -32768 ? -32768 : l;
        audio[i * 2 + 1] = r > 32767 ? 32767 : r < -32768 ? -32768 : r;
    }
}

/* ── API used by assets/js/terminal-commands/doom.js ───────────────────────── */
void DG_Init(void) {}
extern void    doomgeneric_Create(int argc, char **argv);
extern void    doomgeneric_Tick(void);
extern boolean D_WipeStep(void);
extern int     key_nextweapon, key_prevweapon, joybspeed;
extern int     messageToPrint, saveStringEnter, saveSlot;
extern boolean messageNeedsInput;
extern char    savegamestrings[10][24];

static int ready;

/* map: 0 = title screen, else start on ExMy (or MAPxy) */
EXPORT void doom_start(const char *iwad, int episode, int map, int skill)
{
    static char wad[256], ep[8], mp[8], sk[8];
    static char *argv[16];
    int n = 0;
    snprintf(wad, sizeof wad, "%s", iwad);
    snprintf(ep, sizeof ep, "%d", episode);
    snprintf(mp, sizeof mp, "%d", map);
    snprintf(sk, sizeof sk, "%d", skill);
    argv[n++] = "doom";
    argv[n++] = "-iwad"; argv[n++] = wad;
    argv[n++] = "-mb";   argv[n++] = "24";
    if (map) {
        argv[n++] = "-warp";
        if (episode) argv[n++] = ep;
        argv[n++] = mp;
        argv[n++] = "-skill"; argv[n++] = sk;
    }
    doomgeneric_Create(n, argv);
    key_nextweapon = ']';
    key_prevweapon = '[';
    ready = 1;
}

/* one tic (1/35 s): game, picture, sound */
EXPORT void doom_tick(void)
{
    if (!ready || stopped) return;
    if (!D_WipeStep()) {                  /* the melt between screens freezes the game */
        vtic++;
        doomgeneric_Tick();
    }
    mix();
}

/* key: Doom key code; ch: character typed (save names, cheats), 0 if none */
EXPORT void doom_key(int down, int key, int ch)
{
    if (!ready) return;
    if (down && key == KEY_ENTER) {
        if (messageToPrint && messageNeedsInput) key = key_menu_confirm;       /* "press Y" */
        else if (saveStringEnter && !savegamestrings[saveSlot][0])             /* empty name (phones) */
            M_snprintf(savegamestrings[saveSlot], 24, gamemode == commercial ? "MAP%.0d%02d" : "E%dM%d",
                       gamemode == commercial ? 0 : gameepisode, gamemap);
    }
    event_t e = { down ? ev_keydown : ev_keyup, key, down ? ch : 0, 0, 0 };
    D_PostEvent(&e);
}
EXPORT void doom_mouse(int buttons, int dx)
{
    if (!ready || menuactive) return;
    event_t e = { ev_mouse, buttons, dx, 0, 0 };
    D_PostEvent(&e);
}
EXPORT void doom_always_run(int on)   { joybspeed = on ? 29 : 2; }
EXPORT void doom_save_config(void)    { if (ready) M_SaveDefaults(); }
EXPORT int  doom_typing(void)         { return saveStringEnter; }
EXPORT int  doom_in_menu(void)        { return menuactive; }
EXPORT int  doom_in_level(void)       { return gamestate == GS_LEVEL && !demoplayback; }
EXPORT int  doom_health(void)         { return players[consoleplayer].health; }
EXPORT int  doom_map(void)            { return gameepisode * 100 + gamemap; }
EXPORT int  doom_frame_id(void)       { return frame_id; }
EXPORT uint32_t *doom_frame_ptr(void) { return frame; }
EXPORT int16_t  *doom_audio_ptr(void) { return audio; }
EXPORT int  doom_audio_frames(void)   { return SAMPLES_PER_TIC; }
EXPORT int  doom_sample_rate(void)    { return RATE; }
