import base64, gzip, json, unittest, zlib
from research import parse_replay, build
from pathlib import Path
import tempfile

def packet(value):
    return base64.b64encode(gzip.compress(json.dumps(value).encode()))

def example():
    def group(team,row):
        return {"TeamWithPlayerIndex":team,"SpawnPoints":[{"Column":col,"Row":row} for col in range(5)]}
    sets=[{"SpawnPointGroups":[group(0,i),group(1,1-i)]} for i in [0,1]]
    tile={"TileId":"Ground","Elevation":1}
    board={"Width":5,"Height":2,"Tiles":[{"Tile":[tile,tile]} for _ in range(5)],"SpawnPointSets":sets,"Id":"lab"}
    msg={"Name":"MoveUnitMessage","PlayerId":"PRIVATE_VALUE","UnitFeetPositions":[{"Row":1,"Column":3}]}
    return {"MetaData":{"GameVersion":"1.0","Mode":"CampaignEvent","UserId":"PRIVATE_VALUE"},
            "BattleConfiguration":{"Board":board,"SpawnPointSetIndex":0},
            "Messages":[{"Message":{"MessageJson":json.dumps(msg)},"OutputStream":"PRIVATE_VALUE"}]}

class ImportChecks(unittest.TestCase):
    def test_separate_layouts_and_minimal_output(self):
        got=parse_replay(packet(example()),{"lab":1})
        self.assertNotIn("PRIVATE_VALUE",json.dumps(got))
        self.assertTrue(got["pvp"]["differsFromRecorded"])
        self.assertEqual(got["pvp"]["sides"][0][0],[0,1,1])
        self.assertEqual(got["positions"],1)
        self.assertIsNone(parse_replay(packet(example()),{})["pvp"])
    def test_local_inputs(self):
        with tempfile.TemporaryDirectory() as folder:
            config = Path(folder) / "source.json"
            replay = Path(folder) / "input.txt"
            config.write_text(json.dumps({"clientGameConfig": {
                "units": {"lineup": {"a": {"name": "Aster", "FactionId": "Test"}}},
                "battles": {"pvpBoards": [{"BoardId": "lab", "SpawnPointsSet": 1}]}
            }}), encoding="utf8")
            replay.write_bytes(packet(example()))
            data = build(config, [replay])
            self.assertEqual(data["units"][0]["name"], "Aster")
            self.assertEqual(data["samples"][0]["board"], "lab")
            self.assertNotIn("PRIVATE_VALUE", json.dumps(data))
            self.assertNotIn("input.txt", json.dumps(data))

    def test_bad_grid_or_index(self):
        bad=example()
        bad["BattleConfiguration"]["Board"]["Height"]=5
        with self.assertRaises(ValueError):parse_replay(packet(bad),{})
        with self.assertRaises(ValueError):parse_replay(packet(example()),{"lab":2})
    def test_partial_or_trailing_data(self):
        raw=base64.b64decode(packet(example()))
        for blob in [raw[:-8],raw+b"unexpected",b"plain junk"]:
            with self.assertRaises((ValueError,zlib.error)):parse_replay(base64.b64encode(blob),{})
    def test_overlapping_spawns_are_excluded(self):
        bad=example()
        group=bad["BattleConfiguration"]["Board"]["SpawnPointSets"][1]["SpawnPointGroups"][0]
        group["SpawnPoints"][1]["Column"]=0
        self.assertIsNone(parse_replay(packet(bad),{"lab":1})["pvp"])

if __name__=="__main__":unittest.main()
