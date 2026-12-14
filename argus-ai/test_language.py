from datetime import date
from language import day, digits_for_words, nearest, number, sound, was_said
import training
from language import by_part, in_sentence, only_said, without_filler

T = date(2026, 12, 14)   # a Monday
O = ["Argus Technologies Pvt Ltd", "ABC Engineering", "Sri Balaji Industries", "Lakshmi Machine Works", "Titan Precision"]

def test_names():
    for said, want in [("ஆர்கஸ்", O[0]), ("argus technology", O[0]), ("ABC", O[1]), ("ஸ்ரீ பாலாஜி", O[2]), ("balaji industries", O[2]), ("லட்சுமி மெஷின் ஒர்க்ஸ்", O[3]), ("lakshmi machine works", O[3])]:
        best, sure = nearest(said, O)
        print(said, sound(said), best, round(sure))
        assert best == want
    assert nearest("Robert Bosch", O)[1] < 80

def test_numbers():
    assert [number(x) for x in ["50", "1,200", "fifty", "two hundred and fifty", "ஐம்பது", "2.5 kg", "many", 7]] == [50, 1200, 50, 250, 50, 2.5, None, 7]
    assert digits_for_words("ஐம்பது ஷாஃப்ட்") == "50 ஷாஃப்ட்"

def test_days():
    for said, want in [("tomorrow", "2026-12-15"), ("by Friday", "2026-12-18"), ("monday", "2026-12-21"), ("20th December", "2026-12-20"), ("5 jan", "2027-01-05"),
                       ("20/12/2026", "2026-12-20"), ("in 5 days", "2026-12-19"), ("நாளை", "2026-12-15"), ("வெள்ளிக்கிழமை", "2026-12-18"), ("டிசம்பர் 20", "2026-12-20"), ("31/02/2026", ""), ("soon", "")]:
        assert day(said, T) == want, (said, day(said, T))

def test_said():
    assert was_said("shaft", "fifty shafts for ABC") and not was_said("gear box", "fifty shafts for ABC")

def test_training(tmp_path):
    training.DATA = tmp_path
    assert training.differences("Fifty shops for ABC.", "Fifty shafts for ABC") == [("shops", "shafts")]
    training.add_correction("c1", "shops", "shafts"); training.add_correction("c1", "ஆர்கஸ்", "Argus")
    assert training.correct("c1", "Fifty Shops for workshops, ஆர்கஸ் ஆர்கஸ்க்கு") == "Fifty shafts for workshops, Argus ஆர்கஸ்க்கு"
    assert training.correct("c2", "shops") == "shops"                      # another company learns nothing from it
    training.add_example("c1", "Enquiry", "50 shafts for ABC", {"company": "ABC"})
    assert training.similar_examples("c1", "Enquiry", "20 shafts for XYZ")[0]["values"] == {"company": "ABC"}
    assert training.similar_examples("c1", "Invoice", "x") == []
    assert training.company_id("../../etc") == "etc"
    assert training.add_recording("c1", b"x", "a", "en") is False
    training.keep_recordings("c1", True); assert training.add_recording("c1", b"x", "a", "en") and len(training.recordings("c1")) == 1
    training.delete_recordings("c1"); assert not training.recordings("c1")

def test_only_what_was_said():
    assert only_said("Robert Bosch GmbH", "enquiry from robert bosch for 100 plates") == "Robert Bosch"
    assert only_said("ABC Engineering", "லட்சுமி மெஷின் ஒர்க்ஸ் 100 flange வேண்டும்") == ""
    assert without_filler("venum") == "" and without_filler("stainless steel") == "stainless steel"
    assert by_part("Titan", O) == "Titan Precision" and by_part("shaft", ["Spindle Shaft", "Drive Shaft"]) == ""
    assert in_sentence("லட்சுமி மெஷின் ஒர்க்ஸ் 100 flange வேண்டும்", O) == "Lakshmi Machine Works"
    assert in_sentence("ஆர்கஸ் கம்பெனிக்கு 50 ஷாஃப்ட் வேணும்", O) == O[0]
    assert in_sentence("hello how are you", O) == "" and in_sentence("100 valve plates", O) == ""
    assert nearest("ஷாஃப்ட்", ["Shaft", "Flange"])[0] == "Shaft"

def test_changed_numbers_are_not_rules():
    assert training.differences("100 shafts", "200 shafts") == []
