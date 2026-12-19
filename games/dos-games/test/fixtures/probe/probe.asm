; Ludexa DOS probe: a tiny original program for tests (CC0, written for Ludexa).
; Mode 13h; the screen colour says what happened:
;   blue   (1)  started, no saved file
;   yellow (14) started and SAVE.DAT exists (the drive was restored)
;   green  (2)  Enter was pressed
;   red    (4)  S was pressed: SAVE.DAT written
; Esc returns to text mode and exits.
org 100h
start:
    mov ax, 0013h
    int 10h
    mov ax, 3D00h          ; open SAVE.DAT read-only
    mov dx, fname
    int 21h
    mov al, 1
    jc .nofile
    mov bx, ax
    mov ah, 3Eh            ; close
    int 21h
    mov al, 14
.nofile:
    call fill
keyloop:
    xor ah, ah
    int 16h
    cmp al, 13
    je .enter
    cmp al, 27
    je .quit
    and al, 0DFh           ; upper case
    cmp al, 'S'
    je .save
    jmp keyloop
.enter:
    mov al, 2
    call fill
    jmp keyloop
.save:
    mov ah, 3Ch            ; create SAVE.DAT
    xor cx, cx
    mov dx, fname
    int 21h
    jc keyloop
    mov bx, ax
    mov ah, 40h            ; write
    mov cx, 6
    mov dx, payload
    int 21h
    mov ah, 3Eh
    int 21h
    mov al, 4
    call fill
    jmp keyloop
.quit:
    mov ax, 0003h
    int 10h
    mov ax, 4C00h
    int 21h
fill:                      ; fill the 320x200 screen with colour AL
    push es
    mov bx, 0A000h
    mov es, bx
    xor di, di
    mov cx, 64000
    rep stosb
    pop es
    ret
fname   db 'SAVE.DAT', 0
payload db 'LUDEXA'
