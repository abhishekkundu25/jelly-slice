// The code of a vertex packs its surface kind, its medium and the number of its pocket, from 1 on. 1 is added to it, so that
// it can be below zero for jelly that is clearer than others. More than 11 bits would not survive in half a float.
int codeOf(float packed) { return int(abs(packed) + 0.5) - 1; }
#define KIND(code) ((code) & 3)
// Of loose liquid, which has no pocket.
#define DROP_MEDIUM(code) (((code) >> 2) & 31)
#ifdef AIRBORNE
// There are many pockets in the sky, so the number of one takes the place of the medium, which the pocket knows itself.
#define CORE(code) ((code) >= 1024 ? ((code) - 1024) >> 2 : -1)
#define MEDIUM(code) ((code) >= 1024 ? JELLY(CORE(code)) : ((code) >> 2) & 31)
#else
#define MEDIUM(code) (((code) >> 2) & 31)
#define CORE(code) ((((code) >> 7) & 15) - 1)
#endif
