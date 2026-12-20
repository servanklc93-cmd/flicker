; A ball that bounces off the walls. Runs on all three machines.

        ld   v0, 30             ; x
        ld   v1, 12             ; y
        ld   v2, 1              ; x speed
        ld   v3, 1              ; y speed
        ld   i, ball
        drw  v0, v1, 4

loop:   ld   v4, 1              ; one frame
        ld   dt, v4
wait:   ld   v4, dt
        se   v4, 0
        jp   wait

        drw  v0, v1, 4          ; drawing twice erases
        add  v0, v2
        add  v1, v3
        sne  v0, 0
        ld   v2, 1
        sne  v0, 60
        ld   v2, -1
        sne  v1, 0
        ld   v3, 1
        sne  v1, 28
        ld   v3, -1
        drw  v0, v1, 4
        jp   loop

ball:   db   .##....., ####...., ####...., .##.....
