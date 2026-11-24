/* c10: 64-bit flag fields the emitter tests with plain & (readability step e): fields whose
 * every store keeps them below 2^32, masks below and at bit 31, tests in conditions, against
 * zero and as values; and fields it must leave on 64-bit helpers (a value past 2^32, its
 * address taken, += on it) */
#include <stdio.h>
struct pm { const char *name; unsigned long f1, f2; long w; unsigned long big, addr, sum; };
#define F_LOW 0x00000004UL
#define F_31  0x80000000UL
#define F_30  0x40000000UL
static struct pm tab[] = {
    { "a", F_LOW | F_31, F_30, 3, 1UL, 0, 0 },
    { "b", F_31, 0, 0, 0x100000000UL, 0, 0 },
    { "c", 0, F_LOW | F_30, 5, 0, 0, 0 },
};
static void bump(unsigned long *p) { *p |= 0x10UL; }
static int has(const struct pm *p, unsigned long m) { return (p->f1 & m) != 0; }
int main(void) {
    int i;
    tab[2].f1 |= F_31;
    tab[1].f2 ^= F_LOW;
    tab[0].f2 &= ~F_30;
    tab[1].w = tab[0].w & 1;
    bump(&tab[0].addr);
    tab[2].sum += 0xFFFFFFFFUL;
    tab[2].sum += 0xFFFFFFFFUL;
    for (i = 0; i < 3; i++) {
        const struct pm *p = &tab[i];
        printf("%s cond %d %d %d", p->name, (p->f1 & F_31) ? 1 : 0, (p->f1 & F_LOW) != 0, !(p->f2 & F_30));
        printf(" val %lu %lu %lu %lu", p->f1 & F_LOW, p->f1 & F_31, p->f2 & p->f1, p->f1 & p->f1);
        printf(" eq %d %d", (p->f1 & F_31) == F_31, (p->f1 & p->f2) == 0);
        printf(" or %lu w %ld", p->f2 | F_LOW, p->w & 1);
        printf(" kept %lu %lu %lu %d\n", p->big & 0x100000000UL, p->addr & 0x10UL, p->sum & 0xFFFFFFFFUL, has(p, F_31));
    }
    return 0;
}
