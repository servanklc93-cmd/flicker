; Bubble sort you can watch: 64 random heights, one dot each.
; It never waits for the screen, so it also serves to measure speed.

start:  cls
        ld   v3, 0
fill:   rnd  v0, 31
        ld   i, heights
        add  i, v3
        ld   [i], v0
        call dot
        add  v3, 1
        se   v3, 64
        jp   fill

again:  ld   v9, 0              ; nothing swapped in this pass yet
        ld   v3, 0
pair:   ld   i, heights
        add  i, v3
        ld   v1, [i]            ; v0, v1: this column and the next
        ld   v2, v1
        sub  v2, v0             ; vf is 0 when the next one is lower
        se   vf, 0
        jp   fine
        call dot                ; take both dots away
        ld   v4, v0
        ld   v0, v1
        add  v3, 1
        call dot
        ld   v0, v4             ; and put them back the other way round
        call dot
        add  v3, -1
        ld   v0, v1
        call dot
        ld   v1, v4
        ld   i, heights
        add  i, v3
        ld   [i], v1
        ld   v9, 1
fine:   add  v3, 1
        se   v3, 63
        jp   pair
        se   v9, 0
        jp   again

        ld   v0, 60             ; sorted: look at it for a second
        ld   dt, v0
rest:   ld   v0, dt
        se   v0, 0
        jp   rest
        jp   start

dot:    ld   v5, 31             ; the dot of column v3, at height v0
        sub  v5, v0
        ld   i, pixel
        drw  v3, v5, 1
        ret

pixel:  db   #.......
heights:
