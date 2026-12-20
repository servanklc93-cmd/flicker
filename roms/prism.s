; XO-CHIP: two discs in two bit planes, a third colour where they cross, and a tune.

        high
        ld   i, wave
        audio
        ld   v0, 20             ; the first disc: x, y and its speed
        ld   v1, 10
        ld   v2, 1
        ld   v3, 1
        ld   v4, 90             ; the second
        ld   v5, 30
        ld   v6, -2
        ld   v7, 1
        ld   v8, 0              ; which note
        ld   v9, 0              ; frames until the next one
        call both

loop:   ld   va, 1
        ld   dt, va
        call both               ; drawing them again erases them
        add  v0, v2
        add  v1, v3
        add  v4, v6
        add  v5, v7
        sne  v0, 0
        ld   v2, 1
        sne  v0, 112
        ld   v2, -1
        sne  v1, 0
        ld   v3, 1
        sne  v1, 48
        ld   v3, -1
        sne  v4, 0
        ld   v6, 2
        sne  v4, 112
        ld   v6, -2
        sne  v5, 0
        ld   v7, 1
        sne  v5, 48
        ld   v7, -1
        call both

        se   v9, 0
        jp   quiet
        ld   i, tune
        add  i, v8
        ld   vb-vb, [i]
        pitch vb
        ld   vb, 12
        ld   st, vb
        add  v8, 1
        sne  v8, 8
        ld   v8, 0
        ld   v9, 16
quiet:  add  v9, -1

wait:   ld   va, dt
        se   va, 0
        jp   wait
        jp   loop

both:   ld   i, disc
        plane 1
        drw  v0, v1, 0
        plane 2
        drw  v4, v5, 0
        ret

disc:   dw   .....######.....
        dw   ...##########...
        dw   ..############..
        dw   .##############.
        dw   .##############.
        dw   ################
        dw   ################
        dw   ################
        dw   ################
        dw   ################
        dw   ################
        dw   .##############.
        dw   .##############.
        dw   ..############..
        dw   ...##########...
        dw   .....######.....

wave:   db   0, 255, 0, 255, 0, 255, 0, 255, 0, 255, 0, 255, 0, 255, 0, 255
tune:   db   112, 128, 140, 160, 140, 128, 112, 92
