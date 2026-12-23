const float SHADOW_SEARCH = 0.3;

// The key light is a window, so a shadow is softer the higher up its edge is.
float shadowRadius(float height) { return 0.012 + min(height, 2.6) * 0.1; }
