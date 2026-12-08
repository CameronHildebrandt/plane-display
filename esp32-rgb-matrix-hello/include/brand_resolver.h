#pragma once

#include <ctype.h>
#include <string.h>
#include "brand_sprites.h"

inline bool brandRegistrationMatches(const char* first, const char* second) {
  if (!first || !*first || !second || !*second) return false;
  while (*first || *second) {
    while (*first && !isalnum(static_cast<unsigned char>(*first))) ++first;
    while (*second && !isalnum(static_cast<unsigned char>(*second))) ++second;
    if (toupper(static_cast<unsigned char>(*first)) != toupper(static_cast<unsigned char>(*second))) return false;
    if (!*first) return true;
    ++first;
    ++second;
  }
  return true;
}

inline const BrandDefinition* resolveBrand(const char* operatorCode, const char* callsign, const char* registration) {
  for (size_t i = 0; i < kBrandTailCount; ++i) {
    if (brandRegistrationMatches(registration, kBrandTails[i].registration) ||
        brandRegistrationMatches(callsign, kBrandTails[i].registration)) {
      return &kBrandDefinitions[kBrandTails[i].brandIndex];
    }
  }
  // Prefer a full callsign over a conflicting provider operator guess. For
  // shorter ticket prefixes (such as WS), keep the more specific operator
  // code so WestJet Encore is not mistaken for WestJet.
  if (callsign && *callsign) {
    for (size_t i = 0; i < kBrandPrefixCount; ++i) {
      const size_t length = strlen(kBrandPrefixes[i].prefix);
      if (length >= 3 && strncmp(callsign, kBrandPrefixes[i].prefix, length) == 0 &&
          (!callsign[length] || isdigit(static_cast<unsigned char>(callsign[length])))) {
        return &kBrandDefinitions[kBrandPrefixes[i].brandIndex];
      }
    }
  }
  if (operatorCode && *operatorCode) {
    for (size_t i = 0; i < kBrandPrefixCount; ++i) {
      if (strcmp(operatorCode, kBrandPrefixes[i].prefix) == 0) return &kBrandDefinitions[kBrandPrefixes[i].brandIndex];
    }
  }
  if (callsign && *callsign) {
    for (size_t i = 0; i < kBrandPrefixCount; ++i) {
      const size_t length = strlen(kBrandPrefixes[i].prefix);
      if (length < 3 && strncmp(callsign, kBrandPrefixes[i].prefix, length) == 0 &&
          (!callsign[length] || isdigit(static_cast<unsigned char>(callsign[length])))) {
        return &kBrandDefinitions[kBrandPrefixes[i].brandIndex];
      }
    }
  }
  return nullptr;
}
