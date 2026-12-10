#pragma once
#include <math.h>
#include <stdint.h>

// Clockwise sweep from twelve o'clock. Compute the ray once per frame.
struct RadarSweep {
  float turns, sx, cy;
  explicit RadarSweep(float t = 0) : turns(t), sx(sinf(t * 6.28318530718f)), cy(cosf(t * 6.28318530718f)) {}
  bool revealed(int16_t dx, int16_t dy) const {
    if (dx == 0) return dy < 0 || turns >= 0.5f;
    if (dx > 0 && turns >= 0.5f) return true;
    if (dx < 0 && turns < 0.5f) return false;
    // Within a half-turn the cross product identifies which side of the arm
    // contains the pixel. The tolerance keeps a pixel on the arm included.
    return -dx * cy - dy * sx >= -0.00001f;
  }
};
