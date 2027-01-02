package Plugins::SqueezeDSP::Status;
# What the settings page's Signal tab shows: the playing track, and what our stream of it goes through.
# It comes from the command that LMS built for the stream, so it is what actually runs.
use strict;
use Scalar::Util qw(refaddr weaken);

use Slim::Control::Request;
use Slim::Player::Client;
use Plugins::SqueezeDSP::Output;

# By player id, the last streams of ours: { song, source, resampler, output }. LMS streams the next track while one still
# plays, so there can be two
my %streams;

# Called as one of our streams starts
sub streamStart {
    my ($transcoder, $command) = @_;
    my $id     = $transcoder->{clientid};
    my $client = Slim::Player::Client::getClient($id) or return;
    my $song   = $client->streamingSong() or return;

    my $stream = _describe($transcoder, $command);
    $stream->{source}->{bits} = $song->currentTrack()->samplesize();
    $stream->{song} = $song;
    weaken($stream->{song});

    my @others = grep { $_->{song} && refaddr($_->{song}) != refaddr($song) } @{ $streams{$id} || [] };
    $streams{$id} = [ $stream, @others ? $others[0] : () ];
    return;
}

sub _describe {
    my ($transcoder, $command) = @_;
    # a file's name comes before the engine's own options, so take the last match
    my ($format) = $command =~ /.*\s--formatout=(\w+)/s;
    my ($bits)   = $command =~ /.*\s--bitsout=(\d+)/s;
    my ($max)    = $command =~ /.*\s--maxSampleRate=(\d+)/s;
    my ($mode)   = $command =~ /.*\s--ratemode=(\w+)/s;
    my ($codec)  = ($transcoder->{profile} // '') =~ /^(?:SqueezeDSP:)?(\w+)-/;

    my $source = $transcoder->{sampleRate};
    my $in     = Plugins::SqueezeDSP::Output::decodedRate($transcoder);
    my $rate   = Plugins::SqueezeDSP::Output::outputRate($in, $max, $format, $mode);
    my $output = $format eq 'MP3'
        ? { format => 'MP3', kbps => 320, rate => $rate + 0 }
        : { format => $format eq 'FLC' ? 'FLAC' : $format, bits => $bits + 0, rate => $rate + 0 };

    return {
        source => { type => $codec, rate => $source + 0 },
        output => $output,
        dsp    => { channels => ($transcoder->{channels} || 2) + 0 },
        resampler => $rate == $in ? undef : { tool => 'rate', from => $in + 0, target => $rate + 0 },
    };
}

# The open page asks for this every two seconds
sub statusQuery {
    my $request = shift;
    my $client  = $request->client() or return $request->setStatusBadParams();

    # LMS's own status has the titles as each online service gives them
    my $lms   = Slim::Control::Request::executeRequest($client, [ 'status', '-', 1, 'tags:a' ])->getResults() || {};
    my $track = ($lms->{playlist_loop} || [])->[0] || {};
    my $now   = { mode => $lms->{mode} // 'stop', title => $track->{title}, artist => $track->{artist} };
    $now->{replay_gain} = $lms->{replay_gain} if defined $lms->{replay_gain};

    my $pipeline = {};
    my $master   = $client->master();
    my $song     = $master->playingSong();
    if ($song && $now->{mode} ne 'stop') {
        my ($stream) = grep { $_->{song} && refaddr($_->{song}) == refaddr($song) } @{ $streams{ $master->id() } || [] };
        if ($stream) {
            @$now{ keys %{ $stream->{source} } } = values %{ $stream->{source} };
            $pipeline = { map { $_ => $stream->{$_} } qw(resampler dsp output) };
        }
    }

    $request->addResult('status', { now => $now, pipeline => $pipeline });
    $request->setStatusDone();
}

1;
