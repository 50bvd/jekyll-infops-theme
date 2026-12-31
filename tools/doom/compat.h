/* compat.h — names Chocolate Doom 3.1's OPL player expects and that
 * doomgeneric's older headers do not have (force-included by build.sh). */
#ifndef INFOPS_COMPAT_H
#define INFOPS_COMPAT_H
#include <stdint.h>
#include <stddef.h>

#define SDL_SwapBE16(x) ((uint16_t)__builtin_bswap16((uint16_t)(x)))
#define SDL_SwapBE32(x) ((uint32_t)__builtin_bswap32((uint32_t)(x)))
#define M_fopen  fopen
#define M_remove remove
#define I_Realloc realloc

#define PACKED_STRUCT(...) struct __VA_ARGS__ __attribute__((packed))

typedef enum { opl_doom1_1_666, opl_doom2_1_666, opl_doom_1_9 } opl_driver_ver_t;
#endif
