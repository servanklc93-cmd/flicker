; Rain. Move with 4 and 6 and stay dry. Any key starts again.
; Plain CHIP-8: it runs on the 1977 machine, at the speed that machine drew.

start:  cls
        ld   i, first           ; put the three drops back where they start
        ld   v5, [i]
        ld   i, drops
        ld   [i], v5
        ld   v4, 28             ; where you stand
        ld   v5, 0              ; drops you have let past

        ld   v3, 0
show:   call get
        ld   i, drop
        drw  v0, v1, 2
        add  v3, 2
        se   v3, 6
        jp   show
        ld   i, you
        ld   v6, 28
        drw  v4, v6, 2

loop:   ld   v0, 3
        ld   dt, v0
        ld   v0, 4
        sknp v0
        call left
        ld   v0, 6
        sknp v0
        call right

        ld   v3, 0
each:   call get                ; v0, v1: where this drop is
        se   v1, 28
        jp   fall
        ld   v2, v0             ; it is level with you: is it on you?
        sub  v2, v4
        add  v2, 1
        ld   v6, 7
        sub  v2, v6             ; vf is 0 if it is
        se   vf, 1
        jp   over
fall:   sne  v1, 30
        jp   ground
        ld   i, falling         ; one sprite takes the drop away and puts it two lower
        drw  v0, v1, 4
        add  v1, 2
        jp   keep
ground: ld   i, drop
        drw  v0, v1, 2
        rnd  v0, 0x3e           ; a new one, somewhere along the top
        ld   v1, 0
        drw  v0, v1, 2
        add  v5, 1
keep:   call put
        add  v3, 2
        se   v3, 6
        jp   each

wait:   ld   v0, dt
        se   v0, 0
        jp   wait
        jp   loop

left:   sne  v4, 0
        ret
        add  v4, -2
        ld   i, slide           ; two pixels on at one end, two off at the other
        ld   v6, 28
        drw  v4, v6, 2
        ret

right:  sne  v4, 58
        ret
        ld   i, slide
        ld   v6, 28
        drw  v4, v6, 2
        add  v4, 2
        ret

get:    ld   i, drops
        add  i, v3
        ld   v1, [i]
        ret

put:    ld   i, drops
        add  i, v3
        ld   [i], v1
        ret

over:   ld   v0, 30
        ld   st, v0
        ld   i, score           ; the score as three digits
        ld   b, v5
        ld   v2, [i]
        ld   v6, 24
        ld   v7, 10
        ld   f, v0
        drw  v6, v7, 5
        add  v6, 5
        ld   f, v1
        drw  v6, v7, 5
        add  v6, 5
        ld   f, v2
        drw  v6, v7, 5
        ld   v0, k
        jp   start

you:     db  ######.., ######..
slide:   db  ##....##, ##....##
drop:    db  ##......, ##......
falling: db  ##......, ##......, ##......, ##......
first:   db  10, 0, 30, 10, 52, 20
drops:   db  0, 0, 0, 0, 0, 0
score:   db  0, 0, 0
