#pragma once

#include <stddef.h>
#include <stdint.h>

// Palette entries and pixels live in flash. Fully transparent pixels have an
// alpha of zero; high-colour logos use raw RGBA instead of an indexed palette.
struct BrandSprite {
  uint8_t width;
  uint8_t height;
  bool indexed;
  const uint8_t* palette;
  const uint8_t* pixels;
  const char* name;
};

struct BrandDefinition {
  const char* code;
  const char* fullName;
  uint8_t color[3];
  const BrandSprite* sprite;
};

struct BrandPrefix { const char* prefix; uint16_t brandIndex; };
struct BrandTail { const char* registration; uint16_t brandIndex; };
