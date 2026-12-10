#include "../include/radar_sweep.h"
#include <cassert>
int main() {
  constexpr double circle = 6.283185307179586;
  for (int step = 0; step <= 2000; ++step) {
    const double turns = step / 2000.0;
    RadarSweep sweep(static_cast<float>(turns));
    for (int x = -16; x <= 16; ++x) for (int y = -16; y <= 16; ++y) {
      double a = atan2(static_cast<double>(x), -static_cast<double>(y));
      if (a < 0) a += circle;
      assert(sweep.revealed(x, y) == (a <= turns * circle + 1e-9));
    }
  }
}
