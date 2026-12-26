#!/bin/bash
# Diagnostic for the macOS stall (2026-12-26): a hook process (node scripts/forge.js <event>) sometimes hangs for
# minutes on the macOS runner with Node 18. This loop runs beside the tests and, for every such process older than
# 45 s, writes what it and its children are doing (ps, load, and a native stack sample) to the file given as $1.
out="$1"
: > "$out"
while true; do
  ps -axo pid=,ppid=,etime=,state=,command= | grep "scripts/forge.js" | grep -v grep | while read -r pid ppid etime state cmd; do
    secs=$(echo "$etime" | awk -F'[-:]' '{n=NF; s=$n+60*$(n-1); if(n>2)s+=3600*$(n-2); if(n>3)s+=86400*$(n-3); print s}')
    if [ "${secs:-0}" -ge 45 ] && [ ! -e "/tmp/stall-seen-$pid" ]; then
      touch "/tmp/stall-seen-$pid"
      {
        echo "=== STALLED at $(date -u +%T): pid $pid ppid $ppid etime $etime state $state"
        echo "$cmd" | cut -c1-300
        echo "--- its children"
        kids=$(ps -axo pid=,ppid= | awk -v p="$pid" '$2==p {print $1}')
        for k in $kids; do ps -o pid=,etime=,state=,command= -p "$k" | cut -c1-300; done
        echo "--- its parent chain"
        p="$ppid"; for _ in 1 2 3; do ps -o pid=,ppid=,etime=,state=,command= -p "$p" | cut -c1-200; p=$(ps -o ppid= -p "$p" | tr -d ' '); [ -z "$p" ] && break; done
        echo "--- every node and git process"
        ps -axo pid=,ppid=,etime=,state=,%cpu=,command= | grep -E "node|git" | grep -v grep | cut -c1-180
        echo "--- load"
        uptime; vm_stat | head -8
        echo "--- sample of $pid"
        sample "$pid" 2 2>&1 | head -120
        for k in $kids; do echo "--- sample of child $k"; sample "$k" 2 2>&1 | head -80; done
        echo
      } >> "$out" 2>&1
    fi
  done
  sleep 15
done
