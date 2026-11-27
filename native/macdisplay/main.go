// Command macdisplay holds a virtual monitor open for a SecondLife session.
package main

import (
    "context"
    "errors"
    "flag"
    "fmt"
    "os"
    "os/signal"
    "syscall"
    "time"

    "github.com/go-macos/virtualdisplay"
)

func main() {
    width := flag.Int("width", 1920, "display width in pixels")
    height := flag.Int("height", 1080, "display height in pixels")
    check := flag.Bool("check", false, "check API availability without creating a display")
    smoke := flag.Bool("smoke", false, "verify a display appears and disappears, then exit")
    flag.Parse()
    ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
    defer stop()
    if err := run(ctx, *width, *height, *check, *smoke); err != nil {
        fmt.Fprintln(os.Stderr, err)
        os.Exit(1)
    }
}

func run(ctx context.Context, width, height int, check, smoke bool) (err error) {
    if width < 640 || width > 4096 || height < 360 || height > 4096 {
        return errors.New("choose a width from 640 to 4096 and height from 360 to 4096")
    }
    if err := virtualdisplay.Available(); err != nil { return err }
    if check { fmt.Println("Virtual display API available"); return nil }
    display, err := virtualdisplay.Open(virtualdisplay.Spec{
        Name: "SecondLife", Width: uint32(width), Height: uint32(height),
    })
    if err != nil { return err }
    id := display.ID()
    defer func() {
        if closeErr := display.Close(); closeErr != nil { err = errors.Join(err, closeErr); return }
        err = errors.Join(err, virtualdisplay.WaitGone(5*time.Second, id))
    }()
    ids, err := virtualdisplay.ActiveDisplayIDs()
    if err != nil { return err }
    active := false
    for _, candidate := range ids { if candidate == id { active = true; break } }
    if !active { return fmt.Errorf("display %d was created but did not appear in the active display list", id) }
    fmt.Printf("SecondLife monitor %d is active (%d × %d). Choose it in the host screen picker. Ctrl+C removes it.\n", id, width, height)
    if !smoke { <-ctx.Done() }
    return nil
}
