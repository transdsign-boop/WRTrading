# How to Start the Server

## Normal Startup

**ALWAYS use Replit's green "Run" button to start the server.**

The Run button will execute `npm run dev` and manage the process correctly.

## If You Need to Restart

If the server needs to be restarted:

1. Run: `./restart-server.sh`
2. This will kill all server processes
3. Then **click the green "Run" button** to start fresh

## DO NOT

- ❌ Don't run `npm run dev` manually in multiple terminals
- ❌ Don't use background processes (`&`) to start the server
- ❌ Don't start the server from Claude Code commands

## Why?

Running multiple server instances causes **EADDRINUSE** errors (port 5000 already in use).

The Replit Run button ensures only ONE instance runs at a time.
