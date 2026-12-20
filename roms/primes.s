; Counts the primes below 256 by trying every divisor, over and over.
; Nothing but arithmetic and jumps: the best case for the recompiler.

start:  ld   v5, 0              ; primes so far
        ld   v0, 2              ; the number on trial
try:    ld   v1, 2              ; what it is divided by
div:    sne  v1, v0
        jp   prime              ; nothing below it divides it
        ld   v2, v0
take:   sub  v2, v1             ; take the divisor away until it won't go
        se   vf, 0
        jp   take
        add  v2, v1             ; what is left over
        sne  v2, 0
        jp   next
        add  v1, 1
        jp   div
prime:  add  v5, 1
next:   add  v0, 1
        se   v0, 0
        jp   try

        cls                     ; the count, in decimal
        ld   i, digits
        ld   b, v5
        ld   v2, [i]
        ld   v3, 24
        ld   v4, 13
        ld   f, v0
        drw  v3, v4, 5
        add  v3, 5
        ld   f, v1
        drw  v3, v4, 5
        add  v3, 5
        ld   f, v2
        drw  v3, v4, 5
        jp   start

digits: db   0, 0, 0
