"""Summarize local reference inputs. Do not distribute generated data."""
import argparse
import base64
from collections import Counter
import hashlib
import json
from pathlib import Path
import zlib


def read_limited(path, limit):
    with path.open("rb") as source:
        data = source.read(limit + 1)
    if len(data) > limit:
        raise ValueError("oversized input")
    return data


def fact(s):
    if not isinstance(s,str) or not 0 < len(s) <= 100 or not s.isprintable(): raise ValueError("invalid label")
    return s

def parse_replay(blob,pool):
    stream=zlib.decompressobj(31)
    raw=stream.decompress(base64.b64decode(b"".join(blob.split()),validate=True),6_000_000)
    if not stream.eof or stream.unused_data: raise ValueError("invalid or oversized gzip")
    replay=json.loads(raw)
    config=replay["BattleConfiguration"]
    board=config["Board"]
    key=fact(board["Id"])
    columns,rows=board["Width"],board["Height"]
    if not (0<columns<=32 and 0<rows<=32 and len(board["Tiles"])==columns and all(len(col["Tile"])==rows for col in board["Tiles"])): raise ValueError("invalid grid")
    tiles=[tile for col in board["Tiles"] for tile in col["Tile"]]
    terrain=Counter(fact(t["TileId"]) for t in tiles)
    heights=[int(t["Elevation"]) for t in tiles]
    spawn=config["SpawnPointSetIndex"]
    if not 0<=spawn<len(board["SpawnPointSets"]):raise ValueError("bad spawn")
    group=board["SpawnPointSets"][spawn]["SpawnPointGroups"]
    def on_grid(p):
        return 0<=p["Column"]<columns and 0<=p["Row"]<rows
    positions=[p for g in group for p in g["SpawnPoints"]]
    # Compare recorded slots to slots indicated by the separate PvP catalogue.
    # Never fall back to the event's formation if the PvP set is unavailable.
    pvp=None
    if key in pool and pool[key] is not None:
        selected=pool[key]
        if not 0<=selected<len(board["SpawnPointSets"]):raise ValueError("missing PvP set")
        def sides(index):
            groups=board["SpawnPointSets"][index]["SpawnPointGroups"]
            result=[]
            for team in (0,1):
                coords=[]
                for g in groups:
                    if g["TeamWithPlayerIndex"]!=team:continue
                    for p in g["SpawnPoints"]:
                        if not on_grid(p):raise ValueError("bad placement")
                        x,y=p["Column"],p["Row"]
                        tile=board["Tiles"][x]["Tile"][y]
                        coords.append([x,y,int(tile["Elevation"])])
                result.append(sorted(coords))
            return result
        projected=sides(selected)
        pairs=[tuple(p[:2]) for side in projected for p in side]
        if all(len(side)==5 for side in projected) and len(set(pairs))==10:
            pvp=dict(index=selected,sides=projected,differsFromRecorded=projected!=sides(spawn))
    actions=Counter()
    placed=0
    for event in replay["Messages"]:
        message=json.loads(event["Message"]["MessageJson"])
        label=message["Name"]
        actions[label if label in ("MoveUnitMessage","ActiveAbilityMessage","EndTurnMessage","AddUnitMessage","StartBattleMessage") else "other"]+=1
        for p in message.get("UnitFeetPositions",[]) or []:
            if on_grid(p):placed+=1
    meta=replay["MetaData"]
    return dict(board=key,version=fact(meta["GameVersion"]),mode=fact(meta["Mode"]),
        columns=columns,rows=rows,tiles=len(tiles),terrain=dict(terrain),elevation=[min(heights),max(heights)],
        arenaPool=key in pool,arenaRecording=meta["Mode"] in ("Arena","PvP","Pvp"),sameSpawn=pool.get(key)==spawn,
        spawnSet=spawn,spawnCells=sum(map(on_grid,positions)),events=sum(actions.values()),types=dict(actions),
        positions=placed,digest=hashlib.sha256(blob).hexdigest(),pvp=pvp)

def build(snapshot, replays):
    body=read_limited(snapshot,30_000_000)
    config=json.loads(body)["clientGameConfig"]
    units=[]
    for key,v in config["units"]["lineup"].items():
        movement=v.get("Movement")
        if movement is not None and (type(movement)!=int or not 0<=movement<=20):raise ValueError("movement")
        units.append(dict(id=fact(key),name=fact(v["name"]),faction=fact(v["FactionId"]),movement=movement,
                          traits=[fact(t) for t in v.get("traits",[]) if t!="Hero"]))
    pool={fact(v['BoardId']):v.get('SpawnPointsSet') for v in config["battles"]["pvpBoards"]}
    data=dict(configDigest=hashlib.sha256(body).hexdigest(),units=units,
              pool=[dict(id=k,spawnSet=v) for k,v in pool.items()],samples=[])
    for path in replays:
        summary=parse_replay(read_limited(path,1_000_000),pool)
        data["samples"].append(summary)
    return data


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("replays", type=Path, nargs="*")
    args = parser.parse_args()
    data = build(args.snapshot, args.replays)
    with args.output.open("x", encoding="utf8") as output:
        json.dump(data, output, indent=2, ensure_ascii=False)
