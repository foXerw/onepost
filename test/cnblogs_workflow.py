"""Exercise the exact workflow Python offline with synthetic GitHub and CNBlogs APIs."""
from pathlib import Path
import base64, json, textwrap, unittest, io


workflow = (Path(__file__).parent / "../src/integrations/cnblogs.yml").read_text()
code = textwrap.dedent(workflow.split("python3 - <<'PY'\n", 1)[1]).rsplit("\nPY", 1)[0]
ctx = {}
exec(code.rsplit("\nrun()", 1)[0],ctx)
article = dict(slug="serial-log", draft=False, title="测试", date="2024-06-01", body="实验", summary="摘要",tags=["实验"],mode="draft",isAigc=False,version=1)
rev = "ab" * 20
env = dict(GITHUB_EVENT_PATH="simulated-event", GITHUB_RUN_ID="7",
           GITHUB_REPOSITORY="sample/delivery", GITHUB_REF_NAME="main", GH_WRITE="fixture-git", BLOG_PAT="fixture-post")
class Workflow(unittest.TestCase):
    def setUp(self):
        self.doc = article.copy()
        self.ledger, self.ghWrites, self.sends, self.notes = None, [], [], []
        self.abort, self.changed, self.public, self.race = False, False, False, False
        self.event=dict(slug=article["slug"],action="draft",sha=rev)
        ctx.update(env=env.copy(), request=self.transport,
                   open=lambda *a, **kw:io.StringIO(json.dumps({"client_payload":self.event})))
    def transport(self,url,headers,data=None,*,method="GET",missing=False):
        base="https://api.github.com/repos/sample/delivery"
        if url.startswith(base):
            self.assertEqual(headers["Authorization"],"Bearer fixture-git")
            if url==base:
                return {"private":not self.public,"visibility":"private","full_name":"sample/delivery",
                        "default_branch":"main","fork":False}
            path=url.split("/contents/")[1].split("?")[0]
            is_receipt=path=="onepost/receipts/serial-log.json"
            self.assertTrue(is_receipt or path=="onepost/outbox/serial-log.json")
            if method=="PUT":
                self.assertTrue(is_receipt)
                if self.ledger is None:
                    self.assertNotIn("sha",data)
                    if self.race:
                        raise SystemExit("conflict")
                else:
                    self.assertEqual(data["sha"],"a"*40)
                self.ledger=json.loads(base64.b64decode(data["content"]))
                self.ghWrites.append(self.ledger)
                return {"content":{"sha":"a"*40}}
            obj=self.ledger if is_receipt else self.doc
            if not obj:
                return None
            raw=json.dumps(obj).encode()
            return dict(type="file",path=path,encoding="base64",size=len(raw),sha="a"*40 if is_receipt else ("e"*40 if self.changed else rev),
                        content=base64.b64encode(raw).decode())
        self.assertEqual(method,"POST")
        self.assertEqual(headers,{"Authorization":"Bearer fixture-post","Authorization-Type":"pat"})
        self.sends.append(data)
        if self.abort == "denied":
            raise ctx["AuthenticationDenied"]
        if self.abort:
            raise SystemExit("ambiguous")
        if url.endswith("/reviewStatus:check"):
            self.assertEqual(data,{"postId":42})
            return {"success":True,"value":{"reviewStatus":1,"postId":42}}
        self.assertEqual(url,"https://i.cnblogs.com/openapi/v1/posts")
        self.assertEqual(self.ledger["status"],"pending")
        return {"success":True,"value":{"postId":42}}
    def mode(self,m="draft"):
        self.event["action"]=m
        if m!="review":
            self.doc["mode"]=m
    def test_unknown_action(self):
        self.event["action"]="bad"
        with self.assertRaises(SystemExit):ctx["run"]()
        self.assertFalse(self.ghWrites or self.sends)
    def test_draft_and_duplicate(self):
        self.mode()
        ctx["run"]()
        self.assertIs(self.sends[0]["isPublished"],False)
        self.assertEqual(self.sends[0]["body"],article["body"])
        self.assertEqual(self.ledger["postId"],42)
        self.mode("publish")
        with self.assertRaises(SystemExit): ctx["run"]()
        self.assertEqual(len(self.sends),1)
        self.assertNotIn("fixture-",str(self.notes+self.ghWrites+self.sends))
    def test_publish_and_review(self):
        self.mode("publish")
        self.doc["isAigc"]=True
        ctx["run"]()
        self.assertIs(self.sends[0]["isPublished"],True)
        self.assertIs(self.sends[0]["isAigc"],True)
        self.mode("review")
        ctx["run"]()
        self.assertEqual(self.ledger["review"],1)
    def test_stale(self):
        self.mode()
        self.changed=True
        with self.assertRaises(SystemExit): ctx["run"]()
        self.assertFalse(self.sends or self.ghWrites)
    def test_draft_cannot_be_public_by_renaming_action(self):
        self.mode()
        self.event["action"]="publish"
        with self.assertRaises(SystemExit): ctx["run"]()
        self.assertFalse(self.sends or self.ghWrites)
    def test_refuse_unreleased(self):
        self.mode()
        self.doc["draft"]=True
        with self.assertRaises(SystemExit): ctx["run"]()
        self.assertFalse(self.sends or self.ghWrites)
    def test_refuse_private_metadata(self):
        self.mode()
        self.doc["personal"]="sample"
        with self.assertRaises(SystemExit): ctx["run"]()
        self.assertFalse(self.sends or self.ghWrites)
    def test_refuse_nonprivate_repo(self):
        self.mode()
        self.public=True
        with self.assertRaises(SystemExit): ctx["run"]()
        self.assertFalse(self.sends or self.ghWrites)
    def test_missing_secret(self):
        ctx["env"]["BLOG_PAT"]=""
        ctx["run"]()
        self.assertEqual(self.ledger["status"],"setup")
        self.assertFalse(self.sends)
        ctx["env"]["BLOG_PAT"]="fixture-post"
        ctx["run"]()
        self.assertEqual(self.ledger["status"],"submitted")
    def test_ambiguous_response(self):
        self.mode()
        self.abort=True
        with self.assertRaises(SystemExit): ctx["run"]()
        self.abort=False
        with self.assertRaises(SystemExit): ctx["run"]()
        self.assertEqual(len(self.sends),1)
        self.assertEqual(self.ledger["status"],"unknown")
    def test_denied_and_corrected(self):
        self.abort="denied"
        with self.assertRaises(SystemExit): ctx["run"]()
        self.assertEqual(self.ledger["status"],"denied")
        self.abort=False
        ctx["run"]()
        self.assertEqual(self.ledger["status"],"submitted")
    def test_failed_reservation(self):
        self.mode()
        self.race=True
        with self.assertRaises(SystemExit): ctx["run"]()
        self.assertFalse(self.ghWrites or self.sends)
if __name__=="__main__":
    unittest.main(verbosity=2)
